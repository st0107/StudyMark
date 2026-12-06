import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { FileWarning, LoaderCircle } from "lucide-react";
import { pdfjs } from "../pdfEngine";
import type { PdfSelection } from "../pdfAnchorAdapter";
import type { Annotation } from "../../../shared/types";
import { PdfPageView } from "./PdfPageView";
import {
  layoutPages,
  mostVisiblePage,
  pageAtOffset,
  PAGE_GAP,
  type PageLayout,
  type PageSize,
} from "./pageLayout";
import "pdfjs-dist/web/pdf_viewer.css";

interface Props {
  blob: Blob;
  pageNumber: number;
  zoom: number;
  contentVersion: number;
  annotations: Annotation[];
  activeId?: string;
  navigationKey?: number;
  onPageCount: (count: number) => void;
  onVisiblePageChange?: (page: number) => void;
  onSelection: (selection: PdfSelection | null) => void;
  onOpenNotes: (notes: Annotation[], trigger: HTMLButtonElement) => void;
  selection?: PdfSelection | null;
}

export function PdfViewport({
  blob,
  pageNumber,
  zoom,
  contentVersion,
  annotations,
  activeId,
  navigationKey = 0,
  onPageCount,
  onVisiblePageChange,
  onSelection,
  onOpenNotes,
  selection,
}: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [fallback, setFallback] = useState<PageSize>({
    width: 612,
    height: 792,
  });
  const [sizes, setSizes] = useState<Record<number, PageSize>>({});
  const [width, setWidth] = useState(650);
  const [view, setView] = useState({ top: 0, height: 800, padding: 27 });
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const pages = useMemo(
    () => layoutPages(pdf?.numPages ?? 0, sizes, fallback, width, zoom),
    [pdf, sizes, fallback, width, zoom],
  );
  const layoutRef = useRef<PageLayout[]>([]);
  const scrollPosition = useRef({ top: 0, left: 0, padding: 27 });
  const reportedPage = useRef(pageNumber);
  const expectedScroll = useRef<number | null>(null);
  const initialized = useRef(false);
  const lastNavigation = useRef({ key: navigationKey, activeId });
  const pendingJump = useRef<{ page: number; annotationId?: string } | null>(
    null,
  );
  const latest = useRef({
    selection,
    onVisiblePageChange,
    onSelection,
    annotations,
    contentVersion,
    pages,
  });
  latest.current = {
    selection,
    onVisiblePageChange,
    onSelection,
    annotations,
    contentVersion,
    pages,
  };
  const frame = useRef<number | undefined>(undefined);

  const measure = useCallback(() => {
    const host = hostRef.current;
    const layout = latest.current.pages;
    if (!host) return;
    const padding = parseFloat(getComputedStyle(host).paddingTop) || 0;
    scrollPosition.current = { top: host.scrollTop, left: host.scrollLeft, padding };
    setView({ top: host.scrollTop, height: host.clientHeight, padding });
    if (!initialized.current || !layout.length) return;
    if (pendingJump.current) {
      if (expectedScroll.current === null || Math.abs(host.scrollTop - expectedScroll.current) < 2) return;
      pendingJump.current = null;
    }
    // Programmatic jumps and geometry corrections must not trigger another jump.
    if (
      expectedScroll.current !== null &&
      Math.abs(host.scrollTop - expectedScroll.current) < 2
    )
      return;
    expectedScroll.current = null;
    const next =
      host.scrollTop > 0 &&
      host.scrollTop + host.clientHeight >= host.scrollHeight - 2
        ? layout.length
        : mostVisiblePage(
            layout,
            host.scrollTop - padding,
            host.clientHeight,
            reportedPage.current,
          );
    if (next !== reportedPage.current) {
      reportedPage.current = next;
      latest.current.onVisiblePageChange?.(next);
    }
  }, []);

  const scheduleMeasure = useCallback(() => {
    if (frame.current !== undefined) return;
    frame.current = window.requestAnimationFrame(() => {
      frame.current = undefined;
      measure();
    });
  }, [measure]);

  const handleScroll = useCallback(() => {
    const host = hostRef.current;
    if (host) {
      scrollPosition.current = {
        ...scrollPosition.current,
        top: host.scrollTop,
        left: host.scrollLeft,
      };
    }
    scheduleMeasure();
  }, [scheduleMeasure]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const observer = new ResizeObserver(([entry]) => {
      setWidth(Math.max(240, entry.contentRect.width));
      scheduleMeasure();
    });
    observer.observe(host);
    return () => {
      observer.disconnect();
      window.cancelAnimationFrame(frame.current ?? 0);
      frame.current = undefined;
    };
  }, [scheduleMeasure]);

  useEffect(() => {
    let disposed = false;
    let task: ReturnType<typeof pdfjs.getDocument> | undefined;
    setPdf(null);
    setError("");
    setSizes({});
    initialized.current = false;
    layoutRef.current = [];
    void blob
      .arrayBuffer()
      .then(async (data) => {
        if (disposed) return;
        task = pdfjs.getDocument({
          data: new Uint8Array(data),
          isEvalSupported: false,
        });
        task.onPassword = () => {
          if (disposed) return;
          setError(
            "This PDF is password-protected. Upload an unprotected copy.",
          );
          void task?.destroy();
        };
        const document = await task.promise;
        const first = await document.getPage(1);
        const base = first.getViewport({ scale: 1 });
        if (disposed) return;
        setFallback({ width: base.width, height: base.height });
        setSizes({ 1: { width: base.width, height: base.height } });
        setPdf(document);
        onPageCount(document.numPages);
      })
      .catch((reason: unknown) => {
        if (!disposed)
          setError(
            reason instanceof Error
              ? reason.message
              : "This PDF could not be opened.",
          );
      });
    return () => {
      disposed = true;
      void task?.destroy();
    };
  }, [blob, onPageCount, retry]);

  const updateSize = useCallback((page: number, size: PageSize) => {
    setSizes((current) =>
      current[page]?.width === size.width &&
      current[page]?.height === size.height
        ? current
        : { ...current, [page]: size },
    );
  }, []);

  // Keep the same point on the same page through zoom/resize and measured sizes.
  useLayoutEffect(() => {
    const host = hostRef.current;
    const previous = layoutRef.current;
    if (host && initialized.current && previous.length && pages.length) {
      const padding = parseFloat(getComputedStyle(host).paddingTop) || 0;
      // Shrinking the slots can clamp the DOM scroll position before this
      // effect runs. Map the saved position through the previous layout.
      const position = scrollPosition.current;
      const before =
        previous[pageAtOffset(previous, Math.max(0, position.top - position.padding))];
      const after = pages[before.pageNumber - 1];
      const geometryChanged = after && (Math.abs(after.top - before.top) > 0.5 || Math.abs(after.height - before.height) > 0.5 || Math.abs(after.width - before.width) > 0.5);
      if (geometryChanged && position.top > position.padding) {
        const fraction =
          (position.top - position.padding - before.top) / (before.height + PAGE_GAP);
        host.scrollTo({
          top: after.top + padding + fraction * (after.height + PAGE_GAP),
          left: (position.left * after.width) / before.width,
          behavior: "instant",
        });
      }
      if (geometryChanged) expectedScroll.current = host.scrollTop;
    }
    layoutRef.current = pages;
    measure();
  }, [pages, measure]);

  const jumpToPage = useCallback(
    (page: number, annotationId?: string) => {
      const host = hostRef.current;
      const target = latest.current.pages[page - 1];
      if (!host || !target) return;
      const padding = parseFloat(getComputedStyle(host).paddingTop) || 0;
      const rect = latest.current.annotations.find(
        (item) =>
          item.id === annotationId &&
          item.pageNumber === page &&
          item.anchor?.documentContentVersion === latest.current.contentVersion,
      )?.anchor?.rects[0];
      host.scrollTo({
        top: Math.max(
          0,
          target.top +
            (rect
              ? padding + rect.y * target.height - host.clientHeight / 3
              : 0),
        ),
        left: rect
          ? Math.max(0, rect.x * target.width - host.clientWidth / 3)
          : 0,
        behavior: "instant",
      });
      expectedScroll.current = host.scrollTop;
      measure();
    },
    [measure],
  );

  useLayoutEffect(() => {
    if (!pdf || !pages.length) return;
    const external =
      !initialized.current ||
      pageNumber !== reportedPage.current ||
      navigationKey !== lastNavigation.current.key ||
      (Boolean(activeId) && activeId !== lastNavigation.current.activeId);
    lastNavigation.current = { key: navigationKey, activeId };
    if (!external) return;
    const target = Math.min(pdf.numPages, Math.max(1, pageNumber));
    reportedPage.current = target;
    initialized.current = true;
    pendingJump.current = { page: target, annotationId: activeId };
    jumpToPage(target, activeId);
  }, [pdf, pages.length, pageNumber, navigationKey, activeId, jumpToPage]);

  const pageReady = useCallback(
    (page: number) => {
      const target = pendingJump.current;
      if (target?.page === page) {
        // A deep link can render before its annotation query finishes. Keep
        // the jump pending until its target arrives, unless the user scrolls.
        if (target.annotationId && !latest.current.annotations.some(
          (item) => item.id === target.annotationId && item.pageNumber === page,
        )) return;
        jumpToPage(page, target.annotationId);
        pendingJump.current = null;
      }
    },
    [jumpToPage],
  );

  // A jump to an already rendered page needs no new render-completion callback.
  useEffect(() => {
    const target = pendingJump.current;
    const surface = hostRef.current?.querySelector(
      '.pdf-page-slot[data-page-number="' + target?.page + '"] .pdf-page',
    );
    if (target && surface && !surface.classList.contains("is-loading"))
      pageReady(target.page);
  }, [pageNumber, navigationKey, activeId, annotations, pageReady]);

  const handleSelection = useCallback((next: PdfSelection | null, sourcePage: number) => {
    // A virtualized page can unmount in the same commit that selects another.
    // Its cleanup must not clear the newer page's selection.
    if (!next && latest.current.selection !== undefined && latest.current.selection?.anchor.pageNumber !== sourcePage) return;
    latest.current.selection = next;
    if (next && next.anchor.pageNumber !== reportedPage.current) {
      reportedPage.current = next.anchor.pageNumber;
      latest.current.onVisiblePageChange?.(next.anchor.pageNumber);
    }
    latest.current.onSelection(next);
  }, []);

  const first = pageAtOffset(
    pages,
    Math.max(0, view.top - view.padding - view.height / 2),
  );
  const last = pageAtOffset(pages, view.top - view.padding + view.height * 1.5);
  return (
    <div
      className="pdf-viewport"
      ref={hostRef}
      onScroll={handleScroll}
      tabIndex={0}
      aria-label="Scrollable PDF document"
    >
      {error ? (
        <div role="alert" className="reader-error">
          <FileWarning size={32} />
          <h3>Unable to open this document</h3>
          <p>{error}</p>
          <button
            className="btn btn-primary"
            onClick={() => setRetry((value) => value + 1)}
          >
            Retry
          </button>
        </div>
      ) : !pdf ? (
        <div className="pdf-loading" role="status">
          <LoaderCircle className="spin" size={20} /> Opening document…
        </div>
      ) : (
        pages.map((page, index) => (
          <div
            key={page.pageNumber}
            className="pdf-page-slot"
            data-page-number={page.pageNumber}
            data-current={page.pageNumber === pageNumber}
            style={{ height: page.height + PAGE_GAP }}
          >
            {(index >= first && index <= last) ||
            selection?.anchor.pageNumber === page.pageNumber ? (
              <PdfPageView
                pdf={pdf}
                pageNumber={page.pageNumber}
                width={width}
                zoom={zoom}
                contentVersion={contentVersion}
                annotations={annotations}
                activeId={activeId}
                selection={selection}
                onSelection={(next) => handleSelection(next, page.pageNumber)}
                onOpenNotes={onOpenNotes}
                onSize={updateSize}
                onReady={pageReady}
              />
            ) : (
              <div
                className="pdf-page-placeholder"
                style={{ width: page.width, height: page.height }}
                aria-label={"PDF page " + page.pageNumber + " — scroll to load"}
              />
            )}
            <div className="pdf-page-caption">
              Page {page.pageNumber} of {pdf.numPages}
            </div>
          </div>
        ))
      )}
    </div>
  );
}

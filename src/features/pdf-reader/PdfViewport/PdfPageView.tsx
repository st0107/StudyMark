import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { FileWarning, LoaderCircle } from "lucide-react";
import type { Annotation } from "../../../shared/types";
import { AnnotationLayer } from "../AnnotationLayer";
import { NoteClips } from "../NoteClips";
import { pdfjs } from "../pdfEngine";
import type { PdfSelection } from "../pdfAnchorAdapter";
import { useTouchSelection } from "./useTouchSelection";

interface Props {
  pdf: PDFDocumentProxy;
  pageNumber: number;
  width: number;
  zoom: number;
  contentVersion: number;
  annotations: Annotation[];
  activeId?: string;
  isCurrent?: boolean;
  selection?: PdfSelection | null;
  onSelection: (selection: PdfSelection | null) => void;
  onOpenNotes: (notes: Annotation[], trigger: HTMLButtonElement) => void;
  onSize: (pageNumber: number, size: { width: number; height: number }) => void;
  onReady?: (pageNumber: number) => void;
}

/** One nearby page; the viewport owns document loading and scroll geometry. */
export function PdfPageView({
  pdf,
  pageNumber,
  width,
  zoom,
  contentVersion,
  annotations,
  activeId,
  isCurrent = false,
  selection,
  onSelection,
  onOpenNotes,
  onSize,
  onReady,
}: Props) {
  const pageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const [dimensions, setDimensions] = useState({
    width,
    height: (width * 850) / 650,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [hasText, setHasText] = useState(true);
  const [retry, setRetry] = useState(0);
  const callbacks = useRef({ onSize, onReady });
  callbacks.current = { onSize, onReady };
  const touchSelection = useTouchSelection({
    pageRef,
    pageNumber,
    contentVersion,
    loading,
    layoutKey: `${zoom}:${width}:${retry}`,
    selection,
    onSelection,
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = textRef.current;
    if (!canvas || !container) return;
    let disposed = false;
    let renderTask:
      | ReturnType<Awaited<ReturnType<PDFDocumentProxy["getPage"]>>["render"]>
      | undefined;
    let textLayer: InstanceType<typeof pdfjs.TextLayer> | undefined;
    setLoading(true);
    setError("");
    container.replaceChildren();
    void pdf
      .getPage(pageNumber)
      .then(async (page) => {
        if (disposed) return;
        const base = page.getViewport({ scale: 1 });
        callbacks.current.onSize(pageNumber, {
          width: base.width,
          height: base.height,
        });
        const scale = Math.min(width / base.width, 1.3) * zoom;
        const viewport = page.getViewport({ scale });
        const ratio = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.floor(viewport.width * ratio);
        canvas.height = Math.floor(viewport.height * ratio);
        canvas.style.width = `${viewport.width}px`;
        canvas.style.height = `${viewport.height}px`;
        container.style.setProperty("--scale-factor", String(scale));
        container.style.setProperty("--total-scale-factor", String(scale));
        setDimensions({ width: viewport.width, height: viewport.height });
        renderTask = page.render({
          canvas,
          viewport,
          transform: [ratio, 0, 0, ratio, 0, 0],
        });
        // Observe cancellation immediately, even while text extraction is pending.
        await Promise.all([
          renderTask.promise,
          page.getTextContent().then(async (content) => {
            if (disposed) return;
            setHasText(
              content.items.some(
                (item) => "str" in item && item.str.trim().length > 0,
              ),
            );
            textLayer = new pdfjs.TextLayer({
              textContentSource: content,
              container,
              viewport,
            });
            await textLayer.render();
          }),
        ]);
        if (!disposed) {
          setLoading(false);
          callbacks.current.onReady?.(pageNumber);
        }
      })
      .catch((reason: unknown) => {
        if (
          disposed ||
          (reason instanceof Error &&
            reason.name === "RenderingCancelledException")
        )
          return;
        renderTask?.cancel();
        textLayer?.cancel();
        setError("The page could not be rendered. Please retry.");
        setLoading(false);
        callbacks.current.onReady?.(pageNumber);
      });
    return () => {
      disposed = true;
      renderTask?.cancel();
      textLayer?.cancel();
    };
  }, [pdf, pageNumber, width, zoom, retry]);

  const pageAnnotations = annotations.filter(
    (item) =>
      item.pageNumber === pageNumber &&
      (item.type === "PAGE_NOTE" ||
        item.anchor?.documentContentVersion === contentVersion),
  );
  return (
    <div
      ref={pageRef}
      className={`pdf-page ${loading ? "is-loading" : ""} ${isCurrent ? "is-current" : ""}`}
      data-page-number={pageNumber}
      data-rendered={!loading && !error ? "true" : "false"}
      style={dimensions}
      aria-label={`PDF page ${pageNumber}`}
      tabIndex={0}
    >
      <canvas ref={canvasRef} aria-hidden="true" />
      <AnnotationLayer annotations={pageAnnotations} activeId={activeId} />
      <div className="textLayer" ref={textRef} />
      {!error && (
        <NoteClips
          annotations={pageAnnotations.filter((item) => item.noteText?.trim())}
          pageNumber={pageNumber}
          pageHeight={dimensions.height}
          onOpenNotes={onOpenNotes}
        />
      )}
      {loading && (
        <div className="pdf-loading" role="status">
          <LoaderCircle className="spin" size={20} /> Rendering page{" "}
          {pageNumber}…
        </div>
      )}
      {error && (
        <div role="alert" className="reader-error pdf-page-message">
          <FileWarning size={32} />
          <h3>Unable to open page {pageNumber}</h3>
          <p>{error}</p>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setRetry((value) => value + 1)}
          >
            Retry page {pageNumber}
          </button>
        </div>
      )}
      {!loading && !error && !hasText && (
        <p className="reader-notice pdf-page-message">
          This page has no selectable text. You can still add a page note.
        </p>
      )}
      {touchSelection && (
        <div className="pdf-touch-selection">
          {touchSelection.anchor.rects.map((rect, index) => (
            <span
              key={index}
              className="pdf-touch-selection-rect"
              aria-hidden="true"
              style={{
                left: `${rect.x * 100}%`,
                top: `${rect.y * 100}%`,
                width: `${rect.width * 100}%`,
                height: `${rect.height * 100}%`,
              }}
            />
          ))}
          {(["start", "end"] as const).map((end) => {
            const rect =
              end === "start"
                ? touchSelection.anchor.rects[0]
                : touchSelection.anchor.rects.at(-1)!;
            return (
              <button
                key={end}
                type="button"
                className={`pdf-selection-handle is-${end}`}
                data-selection-end={end}
                aria-label={`Adjust selection ${end}`}
                title="Drag to adjust, or use the arrow keys"
                style={{
                  left: `${(rect.x + (end === "end" ? rect.width : 0)) * 100}%`,
                  top: `${(rect.y + (end === "end" ? rect.height : 0)) * 100}%`,
                }}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}

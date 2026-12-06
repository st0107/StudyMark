import { useEffect, useRef, useState, type RefObject } from "react";
import { captureSelection, type PdfSelection } from "../pdfAnchorAdapter";
import {
  adjacentWord,
  boundaryWord,
  captureTouchRange,
  joinWordRanges,
  wordAtPoint,
  type SelectionEnd,
} from "./touchTextRange";

interface Options {
  pageRef: RefObject<HTMLDivElement | null>;
  pageNumber: number;
  contentVersion: number;
  loading: boolean;
  layoutKey: string;
  selection?: PdfSelection | null;
  onSelection: (selection: PdfSelection | null) => void;
}

interface Gesture {
  id: number;
  x: number;
  y: number;
  active: boolean;
  anchor: Range | null;
  offsetX: number;
  offsetY: number;
}

export function useTouchSelection({
  pageRef,
  pageNumber,
  contentVersion,
  loading,
  layoutKey,
  selection,
  onSelection,
}: Options) {
  const [touchSelection, setTouchSelection] = useState<PdfSelection | null>(
    null,
  );
  const rangeRef = useRef<Range | null>(null);
  const nativeOwnedRef = useRef(false);
  const latest = useRef({ onSelection, selection });
  latest.current = { onSelection, selection };
  const cancelGestureRef = useRef<() => void>(() => {});

  useEffect(() => {
    if (selection === undefined) return;
    if (
      selection?.source === "touch" &&
      selection.anchor.pageNumber === pageNumber
    )
      return;
    rangeRef.current = null;
    if (selection?.anchor.pageNumber !== pageNumber)
      nativeOwnedRef.current = false;
    setTouchSelection(null);
    cancelGestureRef.current();
  }, [selection, pageNumber]);

  useEffect(() => {
    const page = pageRef.current;
    if (!page || loading) return;
    const layer = page.querySelector<HTMLElement>(".textLayer");
    if (!layer) return;
    let timer: number | undefined;
    let revealFrame: number | undefined;
    let gesture: Gesture | null = null;
    let suppressClickUntil = 0;

    const cancelGesture = () => {
      window.clearTimeout(timer);
      timer = undefined;
      gesture = null;
    };
    cancelGestureRef.current = cancelGesture;

    const publish = (range: Range) => {
      const next = captureTouchRange(range, page, pageNumber, contentVersion);
      if (!next) return;
      rangeRef.current = range;
      nativeOwnedRef.current = false;
      setTouchSelection(next);
      latest.current.onSelection(next);
    };
    const clear = () => {
      const current = latest.current.selection;
      const ownsSelection =
        current === undefined || current?.anchor.pageNumber === pageNumber;
      if (ownsSelection && (rangeRef.current || nativeOwnedRef.current))
        latest.current.onSelection(null);
      rangeRef.current = null;
      nativeOwnedRef.current = false;
      setTouchSelection(null);
    };
    const selectTouchMode = () => {
      page.classList.add("custom-touch-selection");
      // A prior mouse selection must not leave an OS selection menu behind.
      if (nativeOwnedRef.current) window.getSelection()?.removeAllRanges();
    };

    if (window.matchMedia?.("(pointer: coarse)").matches) selectTouchMode();

    const isNoteClipEvent = (event: Event) =>
      event.target instanceof Element && event.target.closest(".pdf-note-clips");

    const pointerDown = (event: PointerEvent) => {
      if (isNoteClipEvent(event)) return;
      if (event.pointerType === "touch") selectTouchMode();
      else if (!(event.target as Element).closest(".pdf-selection-handle")) {
        page.classList.remove("custom-touch-selection");
        cancelGesture();
        clear();
      }
    };

    const touchStart = (event: TouchEvent) => {
      cancelGesture();
      if (event.touches.length !== 1 || isNoteClipEvent(event)) return;
      selectTouchMode();
      const touch = event.touches[0];
      const handle = (event.target as Element).closest<HTMLElement>(
        "[data-selection-end]",
      );
      if (handle && rangeRef.current) {
        const end = handle.dataset.selectionEnd as SelectionEnd;
        const word = boundaryWord(rangeRef.current, end);
        const anchor = boundaryWord(
          rangeRef.current,
          end === "start" ? "end" : "start",
        );
        if (!word || !anchor) return;
        const bounds = word.getBoundingClientRect();
        const x = end === "start" ? bounds.left + 1 : bounds.right - 1;
        gesture = {
          id: touch.identifier,
          x: touch.clientX,
          y: touch.clientY,
          active: true,
          anchor,
          offsetX: touch.clientX - x,
          offsetY: touch.clientY - (bounds.top + bounds.height / 2),
        };
        event.preventDefault();
        return;
      }
      gesture = {
        id: touch.identifier,
        x: touch.clientX,
        y: touch.clientY,
        active: false,
        anchor: null,
        offsetX: 0,
        offsetY: 0,
      };
      timer = window.setTimeout(() => {
        if (!gesture) return;
        const word = wordAtPoint(layer, gesture.x, gesture.y, true);
        if (!word) return;
        gesture.active = true;
        gesture.anchor = word;
        suppressClickUntil = Date.now() + 750;
        publish(word);
      }, 450);
    };

    const touchMove = (event: TouchEvent) => {
      if (event.touches.length !== 1) {
        cancelGesture();
        return;
      }
      if (!gesture) return;
      const touch = Array.from(event.touches).find(
        (item) => item.identifier === gesture?.id,
      );
      if (!touch) return;
      if (!gesture.active) {
        if (
          Math.hypot(touch.clientX - gesture.x, touch.clientY - gesture.y) > 10
        )
          cancelGesture();
        return;
      }
      // This listener is deliberately non-passive: ordinary swipes scroll, but
      // dragging after the hold must extend the selection rather than pan.
      if (event.cancelable) event.preventDefault();
      const word = wordAtPoint(
        layer,
        touch.clientX - gesture.offsetX,
        touch.clientY - gesture.offsetY,
      );
      if (word && gesture.anchor) publish(joinWordRanges(gesture.anchor, word));
      suppressClickUntil = Date.now() + 750;
    };

    const touchEnd = (event: TouchEvent) => {
      if (gesture?.active) {
        if (event.cancelable) event.preventDefault();
        suppressClickUntil = Date.now() + 750;
        const end =
          (event.target as Element).closest<HTMLElement>("[data-selection-end]")
            ?.dataset.selectionEnd === "start"
            ? "start"
            : "end";
        // The mobile panel reduces the visible page height. Wait until release
        // to reveal the endpoint so the text never moves under a dragging finger.
        window.cancelAnimationFrame(revealFrame ?? 0);
        revealFrame = window.requestAnimationFrame(() => {
          const viewport = page.closest<HTMLElement>(".pdf-viewport");
          const range = rangeRef.current;
          if (!viewport || !range) return;
          const word = boundaryWord(range, end);
          if (!word) return;
          const bounds = word.getBoundingClientRect();
          const visible = viewport.getBoundingClientRect();
          const padding = Math.min(44, visible.height / 4);
          const delta =
            bounds.bottom + padding > visible.bottom
              ? bounds.bottom + padding - visible.bottom
              : bounds.top - padding < visible.top
                ? bounds.top - padding - visible.top
                : 0;
          if (delta) viewport.scrollBy({ top: delta, behavior: "instant" });
        });
      } else if (gesture && (rangeRef.current || nativeOwnedRef.current)) {
        clear();
      }
      cancelGesture();
    };
    const contextMenu = (event: MouseEvent) => {
      if (page.classList.contains("custom-touch-selection"))
        event.preventDefault();
    };
    const click = (event: MouseEvent) => {
      if (!isNoteClipEvent(event) && Date.now() < suppressClickUntil) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    const nativeSelection = () => {
      // Clearing a previous mouse selection queues selectionchange. Do not let
      // that event dismiss the toolbar and cancel a new touch hold mid-gesture.
      if (rangeRef.current || gesture) return;
      const next = captureSelection(page, pageNumber, contentVersion);
      if (next) {
        nativeOwnedRef.current = true;
        latest.current.onSelection(next);
      } else if (
        nativeOwnedRef.current &&
        !document.activeElement?.closest(".selection-toolbar")
      ) {
        nativeOwnedRef.current = false;
        const native = window.getSelection();
        const pageForNode = (node: Node | null | undefined) =>
          (node instanceof Element ? node : node?.parentElement)?.closest(
            ".pdf-page",
          );
        const anchorPage = pageForNode(native?.anchorNode);
        const focusPage = pageForNode(native?.focusNode);
        // Multiple nearby pages observe the same native event. The previous
        // page must not overwrite the next page's selection with a queued null.
        const movedToAnotherPage =
          native &&
          !native.isCollapsed &&
          anchorPage &&
          anchorPage !== page &&
          anchorPage === focusPage;
        const current = latest.current.selection;
        if (
          !movedToAnotherPage &&
          (current === undefined || current?.anchor.pageNumber === pageNumber)
        )
          latest.current.onSelection(null);
      }
    };
    const keyDown = (event: KeyboardEvent) => {
      const handle = (event.target as Element).closest<HTMLElement>(
        "[data-selection-end]",
      );
      if (
        !handle ||
        !rangeRef.current ||
        !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)
      )
        return;
      event.preventDefault();
      const end = handle.dataset.selectionEnd as SelectionEnd;
      const next = adjacentWord(
        layer,
        rangeRef.current,
        end,
        event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1,
      );
      const anchor = boundaryWord(
        rangeRef.current,
        end === "start" ? "end" : "start",
      );
      if (next && anchor) publish(joinWordRanges(anchor, next));
    };

    page.addEventListener("pointerdown", pointerDown);
    page.addEventListener("touchstart", touchStart, { passive: false });
    page.addEventListener("touchmove", touchMove, { passive: false });
    page.addEventListener("touchend", touchEnd, { passive: false });
    page.addEventListener("touchcancel", cancelGesture);
    page.addEventListener("contextmenu", contextMenu);
    page.addEventListener("click", click, true);
    page.addEventListener("keydown", keyDown);
    page.addEventListener("pointerup", nativeSelection);
    page.addEventListener("keyup", nativeSelection);
    document.addEventListener("selectionchange", nativeSelection);
    return () => {
      cancelGesture();
      window.cancelAnimationFrame(revealFrame ?? 0);
      clear();
      page.removeEventListener("pointerdown", pointerDown);
      page.removeEventListener("touchstart", touchStart);
      page.removeEventListener("touchmove", touchMove);
      page.removeEventListener("touchend", touchEnd);
      page.removeEventListener("touchcancel", cancelGesture);
      page.removeEventListener("contextmenu", contextMenu);
      page.removeEventListener("click", click, true);
      page.removeEventListener("keydown", keyDown);
      page.removeEventListener("pointerup", nativeSelection);
      page.removeEventListener("keyup", nativeSelection);
      document.removeEventListener("selectionchange", nativeSelection);
    };
  }, [pageRef, pageNumber, contentVersion, loading, layoutKey]);

  return selection === undefined || selection?.anchor.pageNumber === pageNumber
    ? touchSelection
    : null;
}

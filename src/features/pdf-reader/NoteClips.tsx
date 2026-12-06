import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Paperclip } from "lucide-react";
import type { Annotation } from "../../shared/types";

// Keep the 44px touch targets separate even when zooming out brings lines together.
const CLIP_HEIGHT = 44;
const PREVIEW_LIMIT = 3;

function groupNotes(annotations: Annotation[], pageHeight: number) {
  const positions = annotations
    .map((note) => {
      const line = note.anchor?.rects[0];
      const center = line ? (line.y + line.height / 2) * pageHeight : 0;
      const top = Math.max(
        0,
        Math.min(center - CLIP_HEIGHT / 2, pageHeight - CLIP_HEIGHT),
      );
      return { note, top };
    })
    .sort((a, b) => a.top - b.top);

  const groups: { notes: Annotation[]; top: number }[] = [];
  for (const { note, top } of positions) {
    const previous = groups.at(-1);
    if (previous && top < previous.top + CLIP_HEIGHT) previous.notes.push(note);
    else groups.push({ notes: [note], top });
  }
  return groups;
}

function placePreview(
  preview: HTMLElement,
  marker: HTMLElement,
  viewport: HTMLElement,
) {
  const button = marker.getBoundingClientRect();
  const bounds = viewport.getBoundingClientRect();
  const left = Math.max(0, bounds.left + viewport.clientLeft) + 4;
  const right = Math.min(window.innerWidth, bounds.left + viewport.clientLeft + viewport.clientWidth) - 4;
  const top = Math.max(0, bounds.top + viewport.clientTop) + 4;
  const bottom = Math.min(window.innerHeight, bounds.top + viewport.clientTop + viewport.clientHeight) - 4;
  const inView = button.bottom > top && button.top < bottom && button.right > left && button.left < right;
  preview.style.visibility = inView ? "visible" : "hidden";
  if (!inView) return;

  const width = Math.min(270, Math.max(0, right - left));
  preview.style.width = `${width}px`;
  preview.style.maxHeight = `${Math.max(0, bottom - top)}px`;
  const height = preview.offsetHeight;
  let x = button.left - width;
  let y = Math.max(top, Math.min(button.top, bottom - height));
  if (x < left) {
    if (right - button.right >= width) {
      x = button.right;
    } else {
      // At high zoom the right margin can be panned into the middle of the
      // viewport. Keep the tooltip touching its button and clear of its hit area.
      x = Math.max(left, Math.min(button.right - width, right - width));
      const below = bottom - button.bottom;
      const above = button.top - top;
      const useBelow = below >= height || below >= above;
      const available = Math.max(0, useBelow ? below : above);
      preview.style.maxHeight = `${available}px`;
      y = useBelow ? button.bottom : button.top - Math.min(height, available);
    }
  }
  preview.style.left = `${x - button.left}px`;
  preview.style.top = `${y - button.top}px`;
}

function NotePreview({
  id,
  pageNumber,
  notes,
}: {
  id: string;
  pageNumber: number;
  notes: Annotation[];
}) {
  const previewRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const preview = previewRef.current;
    const marker = preview?.parentElement;
    const viewport = marker?.closest<HTMLElement>(".pdf-viewport");
    if (!preview || !marker || !viewport) return;

    const place = () => placePreview(preview, marker, viewport);
    place();
    const resize = new ResizeObserver(place);
    resize.observe(viewport);
    viewport.addEventListener("scroll", place, { passive: true });
    return () => {
      resize.disconnect();
      viewport.removeEventListener("scroll", place);
    };
  }, [notes]);

  return (
    <div className="pdf-note-preview" ref={previewRef} id={id} role="tooltip">
      <div className="pdf-note-preview-card">
        <div className="pdf-note-preview-heading">
          <Paperclip size={13} aria-hidden="true" />
          <strong>{notes.length === 1 ? "Note" : `${notes.length} notes`}</strong>
          <span>Page {pageNumber}</span>
        </div>
        {notes.slice(0, PREVIEW_LIMIT).map((note) => (
          <p key={note.id}>{note.noteText}</p>
        ))}
        {notes.length > PREVIEW_LIMIT && (
          <small>+{notes.length - PREVIEW_LIMIT} more</small>
        )}
      </div>
    </div>
  );
}

export function NoteClips({
  annotations,
  pageNumber,
  pageHeight,
  onOpenNotes,
}: {
  annotations: Annotation[];
  pageNumber: number;
  pageHeight: number;
  onOpenNotes: (notes: Annotation[], trigger: HTMLButtonElement) => void;
}) {
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const previewId = hoveredId ?? focusedId;
  const tooltipId = useId();
  useEffect(() => {
    if (!previewId) return;
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setHoveredId(null);
        setFocusedId(null);
      }
    };
    document.addEventListener("keydown", dismiss);
    return () => document.removeEventListener("keydown", dismiss);
  }, [previewId]);

  return (
    <div className="pdf-note-clips">
      {groupNotes(annotations, pageHeight).map(({ notes, top }) => {
        const id = notes[0].id;
        const open = previewId === id;
        const label = notes.length === 1 ? "note" : `${notes.length} notes`;
        return (
          <div
            key={id}
            className="pdf-note-clip-wrap"
            style={{ top }}
            onPointerEnter={(event) => {
              if (event.pointerType !== "touch") setHoveredId(id);
            }}
            onPointerLeave={() => setHoveredId(null)}
          >
            <button
              type="button"
              className="pdf-note-clip"
              aria-label={`Open ${label} on page ${pageNumber}`}
              aria-controls="reader-notes"
              aria-describedby={open ? tooltipId : undefined}
              onFocus={() => {
                setHoveredId(null);
                setFocusedId(id);
              }}
              onBlur={() => setFocusedId(null)}
              onClick={(event) => {
                setHoveredId(null);
                setFocusedId(null);
                onOpenNotes(notes, event.currentTarget);
              }}
            >
              <span className="pdf-note-tab">
                <Paperclip size={16} aria-hidden="true" />
                {notes.length > 1 && <span aria-hidden="true">{notes.length}</span>}
              </span>
            </button>
            {open && <NotePreview id={tooltipId} pageNumber={pageNumber} notes={notes} />}
          </div>
        );
      })}
    </div>
  );
}

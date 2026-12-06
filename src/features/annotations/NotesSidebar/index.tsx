import { useLayoutEffect, useRef, useState } from "react";
import { Highlighter, LockKeyhole, Plus, X } from "lucide-react";
import type { Annotation, HighlightColor } from "../../../shared/types";
import type { NoteDraft } from "../noteDrafts";
import { AnnotationCard } from "../AnnotationCard";
import { NoteEditor } from "../NoteEditor";

export function NotesSidebar({
  annotations,
  page,
  activeId,
  clipRequest,
  onClearClipRequest,
  draft,
  edits,
  loading,
  error,
  hidden = false,
  onRetry,
  onClose,
  onAddNote,
  onSaveDraft,
  onNavigate,
  onUpdate,
  onDelete,
}: {
  annotations: Annotation[];
  page: number;
  activeId?: string;
  clipRequest?: { ids: string[] };
  onClearClipRequest: () => void;
  draft?: NoteDraft;
  edits: Map<string, NoteDraft>;
  loading: boolean;
  error: string;
  hidden?: boolean;
  onRetry: () => void;
  onClose: () => void;
  onAddNote: () => void;
  onSaveDraft: (text: string, color: HighlightColor) => Promise<void>;
  onNavigate: (annotation: Annotation) => void;
  onUpdate: (
    annotation: Annotation,
    note: string,
    color: HighlightColor,
  ) => Promise<void>;
  onDelete: (annotation: Annotation) => Promise<void>;
}) {
  const [filter, setFilter] = useState<"all" | "notes" | "highlights">("all");
  const cardRef = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const lastRequest = useRef<typeof clipRequest>(undefined);
  // Use the clip's reading order even if a save reorders the annotation query.
  const clipped: Annotation[] = [];
  if (clipRequest) {
    const byId = new Map(annotations.map((item) => [item.id, item]));
    for (const id of clipRequest.ids) {
      const item = byId.get(id);
      if (item?.noteText.trim()) clipped.push(item);
    }
  }
  const target = clipped[0];
  const isGroup = clipped.length > 1;
  const currentFilter = target ? "all" : filter;
  const filtered = isGroup
    ? clipped
    : annotations.filter(
        (item) =>
          edits.has(item.id) ||
          currentFilter === "all" ||
          (currentFilter === "notes" ? Boolean(item.noteText) : item.type === "HIGHLIGHT"),
      );
  const targetId = target?.id;
  useLayoutEffect(() => {
    const card = cardRef.current;
    const list = listRef.current;
    if (hidden || !card || !list) return;
    // A refreshed group may have a new first note while another editor has focus.
    if (lastRequest.current === clipRequest && document.activeElement !== document.body) return;
    lastRequest.current = clipRequest;
    card.focus({ preventScroll: true });
    const bounds = card.getBoundingClientRect();
    const viewport = list.getBoundingClientRect();
    if (bounds.top < viewport.top || bounds.bottom > viewport.bottom)
      list.scrollTop += bounds.top - viewport.top - 4;
  }, [clipRequest, hidden, targetId]);
  useLayoutEffect(() => {
    if (!clipRequest || targetId || hidden || loading || error) return;
    // The last requested note was deleted or its saved text was cleared.
    if (document.activeElement === document.body) closeRef.current?.focus({ preventScroll: true });
    onClearClipRequest();
  }, [clipRequest, targetId, hidden, loading, error, onClearClipRequest]);
  return (
    <aside
      id="reader-notes"
      className="notes-sidebar"
      aria-label="My highlights and notes"
      hidden={hidden}
    >
      <div className="notes-sidebar-header">
        <div>
          <h2>
            {isGroup ? `Notes on page ${target.pageNumber}` : "My notes"}{" "}
            <span>{isGroup ? clipped.length : annotations.length}</span>
          </h2>
          {!isGroup && <p>Your thoughts, all in one place.</p>}
        </div>
        <button
          ref={closeRef}
          className="btn btn-icon"
          onClick={onClose}
          aria-label="Close notes sidebar"
        >
          <X size={18} />
        </button>
      </div>
      <div className="notes-private">
        <LockKeyhole size={12} /> Only visible to you
      </div>
      <div className="notes-tabs" role="group" aria-label="Filter annotations">
        {(["all", "highlights", "notes"] as const).map((item) => (
          <button
            key={item}
            aria-pressed={!isGroup && currentFilter === item}
            className={!isGroup && currentFilter === item ? "is-active" : ""}
            onClick={() => {
              setFilter(item);
              onClearClipRequest();
            }}
          >
            {item.charAt(0).toUpperCase() + item.slice(1)}
          </button>
        ))}
      </div>
      <div ref={listRef} className="notes-content">
        {draft && !isGroup && (
          <section className="new-note">
            <h3>
              {draft.selection ? "Note on selection" : `Note on page ${page}`}
            </h3>
            <NoteEditor
              draft={draft}
              selectedText={draft.selection?.text}
              onSave={onSaveDraft}
            />
          </section>
        )}
        {loading && (
          <p role="status" className="notes-status">
            Loading your annotations…
          </p>
        )}
        {error && (
          <div className="alert alert-error" role="alert">
            <p>{error}</p>
            <button className="btn btn-secondary" onClick={onRetry}>
              Retry
            </button>
          </div>
        )}
        {!loading && !error && !filtered.length && !draft && (
          <div className="notes-empty">
            <span>
              <Highlighter size={23} />
            </span>
            <h3>A little insight goes a long way</h3>
            <p>
              Select text in the PDF to highlight it, or add a note to this
              page.
            </p>
          </div>
        )}
        {filtered.map((annotation) => (
          <AnnotationCard
            key={annotation.id}
            annotation={annotation}
            draft={edits.get(annotation.id)}
            active={(targetId ?? activeId) === annotation.id}
            cardRef={targetId === annotation.id ? cardRef : undefined}
            onNavigate={() => onNavigate(annotation)}
            onUpdate={(note, color, rowVersion) =>
              onUpdate({ ...annotation, rowVersion }, note, color)
            }
            onDelete={() => onDelete(annotation)}
          />
        ))}
      </div>
      <div className="notes-sidebar-bottom">
        <button className="btn btn-secondary" onClick={onAddNote}>
          <Plus size={17} /> Add page note
        </button>
        <p>Highlight what matters. Make it yours.</p>
      </div>
    </aside>
  );
}

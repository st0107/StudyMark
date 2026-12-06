import { useId, useState } from "react";
import type { RefObject } from "react";
import { ArrowUpRight, Pencil, StickyNote, Trash2 } from "lucide-react";
import type { Annotation, HighlightColor } from "../../../shared/types";
import { ApiError, errorMessage } from "../../../shared/api/errors";
import { NoteEditor } from "../NoteEditor";
import { openNoteDraft, updateNoteDraft, type NoteDraft } from "../noteDrafts";

export function AnnotationCard({
  annotation,
  draft,
  active,
  cardRef,
  onNavigate,
  onUpdate,
  onDelete,
}: {
  annotation: Annotation;
  draft?: NoteDraft;
  active?: boolean;
  cardRef?: RefObject<HTMLElement | null>;
  onNavigate: () => void;
  onUpdate: (noteText: string, color: HighlightColor, rowVersion: number) => Promise<void>;
  onDelete: () => Promise<void>;
}) {
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const noteId = useId();
  return (
    <article
      ref={cardRef}
      tabIndex={cardRef ? -1 : undefined}
      aria-label={cardRef ? `Note on page ${annotation.pageNumber}` : undefined}
      aria-describedby={cardRef && !draft && annotation.noteText ? noteId : undefined}
      className={`annotation-card ${active ? "is-active" : ""}`}
      style={
        {
          "--annotation-color": annotation.color ?? "#d9e1ed",
        } as React.CSSProperties
      }
    >
      <div className="annotation-card-top">
        <button className="annotation-page" onClick={onNavigate}>
          Page {annotation.pageNumber}
          <ArrowUpRight size={12} />
        </button>
        <span className="annotation-type">
          {annotation.type === "PAGE_NOTE" ? (
            <>
              <StickyNote size={12} /> Page note
            </>
          ) : (
            "Highlight"
          )}
        </span>
      </div>
      {draft ? (
        <NoteEditor
          draft={draft}
          selectedText={annotation.selectedText}
          requireText={annotation.type === "PAGE_NOTE"}
          onSave={async (text, color) => {
            try {
              await onUpdate(
                text, color, draft.rowVersion ?? annotation.rowVersion,
              );
            } catch (reason) {
              if (reason instanceof ApiError && reason.code === "VERSION_CONFLICT") {
                // Only a deliberate retry should use the refreshed version.
                updateNoteDraft(draft, { rowVersion: undefined });
              }
              throw reason;
            }
          }}
        />
      ) : (
        <>
          {annotation.selectedText && (
            <button className="annotation-quote" onClick={onNavigate}>
              {annotation.selectedText}
            </button>
          )}
          {annotation.noteText && (
            <p className="annotation-note" id={noteId}>{annotation.noteText}</p>
          )}
          <div className="annotation-card-footer">
            <time dateTime={annotation.updatedAt}>
              {new Date(annotation.updatedAt).toLocaleDateString(undefined, {
                month: "short",
                day: "numeric",
              })}
            </time>
            <div>
              <button
                className="btn btn-icon"
                aria-label="Edit annotation"
                onClick={() =>
                  openNoteDraft(
                    {
                      userId: annotation.userId,
                      documentId: annotation.documentId,
                      annotationId: annotation.id,
                      rowVersion: annotation.rowVersion,
                      pageNumber: annotation.pageNumber,
                    },
                    annotation.noteText,
                    annotation.color ?? "#FFE066",
                  )
                }
              >
                <Pencil size={14} />
              </button>
              <button
                className="btn btn-icon"
                aria-label="Delete annotation"
                onClick={() => setConfirming(true)}
              >
                <Trash2 size={14} />
              </button>
            </div>
          </div>
          {confirming && (
            <div className="annotation-confirm">
              <p>
                Delete this{" "}
                {annotation.type === "HIGHLIGHT"
                  ? "highlight and its note"
                  : "page note"}
                ?
              </p>
              <button
                className="btn btn-secondary"
                disabled={pending}
                onClick={() => setConfirming(false)}
              >
                Keep it
              </button>
              <button
                className="btn btn-danger"
                disabled={pending}
                onClick={async () => {
                  setPending(true);
                  setError("");
                  try {
                    await onDelete();
                  } catch (reason) {
                    setError(errorMessage(reason));
                  } finally {
                    setPending(false);
                  }
                }}
              >
                {pending ? "Deleting…" : "Delete"}
              </button>
            </div>
          )}
          {error && (
            <p role="alert" className="alert alert-error">
              {error}
            </p>
          )}
        </>
      )}
    </article>
  );
}

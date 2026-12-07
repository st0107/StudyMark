import { useId, useLayoutEffect, useRef } from "react";
import { Check, LoaderCircle } from "lucide-react";
import type { HighlightColor } from "../../../shared/types";
import { highlightColors } from "../../../shared/highlightColors";
import { errorMessage } from "../../../shared/api/errors";
import { closeNoteDraft, updateNoteDraft, type NoteDraft } from "../noteDrafts";

export function NoteEditor({
  draft,
  selectedText,
  requireText = true,
  onSave,
}: {
  draft: NoteDraft;
  selectedText?: string | null;
  requireText?: boolean;
  onSave: (noteText: string, color: HighlightColor) => Promise<void>;
}) {
  const inputId = useId();
  const inputRef = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    if (draft.focusRequested) {
      inputRef.current?.focus();
      updateNoteDraft(draft, { focusRequested: false });
    }
  }, [draft]);
  const { text: note, color, pending, error } = draft;
  return (
    <form
      className="note-editor"
      onSubmit={async (event) => {
        event.preventDefault();
        if (requireText && !note.trim()) {
          updateNoteDraft(draft, { error: "Write a note before saving." });
          return;
        }
        if (pending) return;
        updateNoteDraft(draft, { pending: true, error: "" });
        try {
          await onSave(note.trim(), color);
          closeNoteDraft(draft);
        } catch (reason) {
          updateNoteDraft(draft, { pending: false, error: errorMessage(reason) });
        }
      }}
    >
      {selectedText && <blockquote>{selectedText}</blockquote>}
      {selectedText && (
        <div className="note-colors" role="group" aria-label="Highlight color">
          {highlightColors.map((item) => (
            <button
              type="button"
              key={item.value}
              className={`color-button ${color === item.value ? "is-active" : ""}`}
              style={{ background: item.value }}
              aria-label={`${item.label} highlight`}
              title={`${item.label} highlight`}
              aria-pressed={color === item.value}
              disabled={pending}
              onClick={() => updateNoteDraft(draft, { color: item.value })}
            >
              {color === item.value && <Check size={12} />}
            </button>
          ))}
        </div>
      )}
      <label htmlFor={inputId}>Your note</label>
      <textarea
        id={inputId}
        rows={5}
        maxLength={5000}
        value={note}
        ref={inputRef}
        placeholder="What would you like to remember?"
        disabled={pending}
        onChange={(event) => updateNoteDraft(draft, { text: event.target.value })}
      />
      <small>
        {note.length.toLocaleString()} / 5,000 characters
        {!requireText && " · Leave blank to remove the note"}
      </small>
      {error && (
        <p role="alert" className="alert alert-error">
          {error} Your draft is kept; try saving again.
        </p>
      )}
      <div className="note-editor-actions">
        <button
          className="btn btn-secondary"
          type="button"
          disabled={pending}
          onClick={() => closeNoteDraft(draft)}
        >
          Cancel
        </button>
        <button className="btn btn-primary" disabled={pending} type="submit">
          {pending ? (
            <LoaderCircle size={15} className="spin" />
          ) : (
            <Check size={15} />
          )}
          {pending ? "Saving…" : error ? "Retry save" : "Save note"}
        </button>
      </div>
    </form>
  );
}

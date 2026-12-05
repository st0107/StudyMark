import { useEffect, useSyncExternalStore } from "react";
import type { Annotation, HighlightColor } from "../../shared/types";
import type { PdfSelection } from "../pdf-reader/pdfAnchorAdapter";

interface DraftTarget {
  userId: string;
  documentId: string;
  pageNumber: number;
  annotationId?: string;
  rowVersion?: number;
  selection?: PdfSelection;
}

export interface NoteDraft extends DraftTarget {
  instance: symbol;
  focusRequested: boolean;
  initialText: string;
  initialColor: HighlightColor;
  text: string;
  color: HighlightColor;
  pending: boolean;
  error: string;
}

// Only the running tab holds drafts. Route changes can remount the editor
// without writing private notes or selected PDF passages to browser storage.
const byUser = new Map<string, NoteDraft[]>();
const empty: NoteDraft[] = [];
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useNoteDrafts(userId?: string) {
  return useSyncExternalStore(
    subscribe,
    () => byUser.get(userId ?? "") ?? empty,
  );
}

export function useDraftUnloadGuard(userId?: string) {
  const dirty = useSyncExternalStore(subscribe, () =>
    (byUser.get(userId ?? "") ?? empty).some(
      (draft) =>
        draft.pending ||
        draft.text !== draft.initialText ||
        draft.color !== draft.initialColor,
    ),
  );
  useEffect(() => {
    if (!dirty) return;
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener("beforeunload", warnBeforeUnload);
    return () => window.removeEventListener("beforeunload", warnBeforeUnload);
  }, [dirty]);
}

function publish(userId: string, next: NoteDraft[]) {
  if (next.length) byUser.set(userId, next);
  else byUser.delete(userId);
  listeners.forEach((listener) => listener());
}

export function annotationDraftsById(drafts: NoteDraft[]) {
  const edits = new Map<string, NoteDraft>();
  for (const draft of drafts) {
    if (draft.annotationId) edits.set(draft.annotationId, draft);
  }
  return edits;
}

function discardMatching(userId: string, matches: (draft: NoteDraft) => boolean) {
  const drafts = byUser.get(userId);
  if (!drafts) return;
  const remaining = drafts.filter((draft) => !matches(draft));
  if (remaining.length !== drafts.length) publish(userId, remaining);
}

export function discardDocumentDrafts(userId: string, documentId: string) {
  discardMatching(userId, (draft) => draft.documentId === documentId);
}

// Reconcile only editors already open when this unfiltered request began.
// Newer editors and drafts for other documents survive an older response.
export async function loadAnnotations<T extends Annotation>(
  userId: string | undefined,
  fetchAnnotations: () => Promise<T[]>,
  documentId?: string,
) {
  const existing = byUser.get(userId ?? "") ?? empty;
  const annotations = await fetchAnnotations();
  if (!userId || !existing.length) return annotations;
  const accessibleIds = new Set(annotations.map((item) => item.id));
  const missing = new Set<symbol>();
  for (const draft of existing) {
    if (documentId !== undefined && draft.documentId !== documentId) continue;
    if (draft.annotationId && !accessibleIds.has(draft.annotationId)) {
      missing.add(draft.instance);
    }
  }
  discardMatching(userId, (draft) => missing.has(draft.instance));
  return annotations;
}

export function openNoteDraft(
  target: DraftTarget,
  text = "",
  color: HighlightColor = "#FFE066",
) {
  const drafts = byUser.get(target.userId) ?? empty;
  const alreadyOpen = drafts.some(
    (draft) =>
      draft.documentId === target.documentId &&
      draft.annotationId === target.annotationId,
  );
  if (alreadyOpen) return;
  publish(target.userId, [
    ...drafts,
    {
      ...target,
      instance: Symbol(),
      focusRequested: true,
      initialText: text,
      initialColor: color,
      text,
      color,
      pending: false,
      error: "",
    },
  ]);
}

export function updateNoteDraft(
  draft: NoteDraft,
  changes: Partial<
    Pick<NoteDraft, "text" | "color" | "pending" | "error" | "rowVersion" | "focusRequested">
  >,
) {
  const drafts = byUser.get(draft.userId) ?? empty;
  publish(
    draft.userId,
    drafts.map((current) =>
      current.instance === draft.instance ? { ...current, ...changes } : current,
    ),
  );
}

export function closeNoteDraft(draft: NoteDraft) {
  discardMatching(draft.userId, (current) => current.instance === draft.instance);
}

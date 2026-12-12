import { ApiError } from "./errors";
import { validateAnnotation, validatePage, validateTitle } from "./validation";
import type {
  Annotation,
  StudyDocument,
  UpdateAnnotationInput,
  User,
} from "../types";

export type ChangePayload = (
  | { kind: "upload"; document: StudyDocument; filename: string }
  | { kind: "create"; annotation: Annotation }
  | {
      kind: "edit";
      annotationId: string;
      input: UpdateAnnotationInput;
      conflict?: Annotation;
    }
  | { kind: "remove"; annotationId: string }
  | { kind: "rename"; title: string }
  | { kind: "delete" }
  | { kind: "progress"; page: number }
) & { documentId: string };

export type Change = ChangePayload & {
  key: string;
  time: string;
  attempted?: boolean;
  error?: string;
};

export interface Library {
  documents: Map<string, StudyDocument>;
  annotations: Map<string, Annotation>;
}

export interface AccountCache extends Library {
  // Offline URLs and open editors keep their IDs when the server assigns its own.
  documentIds: Map<string, string>;
  annotationIds: Map<string, string>;
  pending: Change[];
  revision: number;
}

export function emptyCache(): AccountCache {
  return {
    documents: new Map(),
    annotations: new Map(),
    documentIds: new Map(),
    annotationIds: new Map(),
    pending: [],
    revision: 0,
  };
}

export function localId(aliases: Map<string, string>, id: string) {
  for (const [local, server] of aliases) if (server === id) return local;
  return id;
}

export function requireDocument(library: Library, id: string) {
  const document = library.documents.get(id);
  if (!document)
    throw new ApiError(
      "This PDF is unavailable. Open it online first.",
      "DOCUMENT_NOT_FOUND",
      404,
    );
  return document;
}

export function requireAnnotation(library: Library, id: string) {
  const item = library.annotations.get(id);
  if (!item)
    throw new ApiError(
      "This annotation is unavailable.",
      "ANNOTATION_NOT_FOUND",
      404,
    );
  return item;
}

export function forgetDocument(library: Library, id: string) {
  library.documents.delete(id);
  for (const [key, item] of library.annotations) {
    if (item.documentId === id) library.annotations.delete(key);
  }
}

// Project unacknowledged changes over the last server snapshot. Refreshes and
// acknowledgements can replace that snapshot without overwriting later edits.
export function applyChange(library: Library, change: Change) {
  const id = change.documentId;
  const document = library.documents.get(id);
  const count = (delta: number) => {
    if (document)
      library.documents.set(id, {
        ...document,
        annotationCount: Math.max(0, document.annotationCount + delta),
      });
  };
  switch (change.kind) {
    case "upload":
      library.documents.set(id, change.document);
      break;
    case "create":
      if (document) {
        if (!library.annotations.has(change.annotation.id)) count(1);
        library.annotations.set(change.annotation.id, change.annotation);
      }
      break;
    case "edit": {
      const note = library.annotations.get(change.annotationId);
      if (note)
        library.annotations.set(note.id, {
          ...note,
          ...change.input,
          rowVersion: change.input.rowVersion + 1,
          updatedAt: change.time,
        });
      break;
    }
    case "remove":
      if (library.annotations.delete(change.annotationId)) count(-1);
      break;
    case "rename":
      if (document)
        library.documents.set(id, {
          ...document,
          title: change.title,
          updatedAt: change.time,
        });
      break;
    case "delete":
      forgetDocument(library, id);
      break;
    case "progress":
      if (document)
        library.documents.set(id, { ...document, lastPage: change.page });
      break;
  }
}

export function currentLibrary(state: AccountCache): Library {
  const library = {
    documents: new Map(state.documents),
    annotations: new Map(state.annotations),
  };
  for (const change of state.pending) applyChange(library, change);
  return library;
}

export function enqueueChange(
  state: AccountCache,
  change: Change,
  files: IDBObjectStore,
  who: User,
  file?: Blob,
) {
  checkChange(currentLibrary(state), change, who);
  const id = change.documentId;
  const upload = state.pending.find(
    (p) => p.kind === "upload" && p.documentId === id && !p.attempted,
  );
  if (change.kind === "delete" && upload) {
    state.pending = state.pending.filter((p) => p.documentId !== id);
    files.delete([who.id, id]);
  } else if (change.kind === "rename" && upload?.kind === "upload") {
    upload.document.title = change.title;
  } else if (
    change.kind === "remove" &&
    state.pending.some(
      (p) =>
        p.kind === "create" &&
        p.annotation.id === change.annotationId &&
        !p.attempted,
    )
  ) {
    state.pending = state.pending.filter((p) => {
      if (p.kind === "create") return p.annotation.id !== change.annotationId;
      if (p.kind === "edit" || p.kind === "remove")
        return p.annotationId !== change.annotationId;
      return true;
    });
  } else {
    if (change.kind === "progress") {
      state.pending = state.pending.filter(
        (p) => p.kind !== "progress" || p.documentId !== id || p.attempted,
      );
    }
    if (file) files.put(file, [who.id, id]);
    state.pending.push(change);
  }
  state.revision++;
}

export function checkChange(library: Library, change: Change, user: User) {
  if (change.kind === "upload") {
    if (change.document.scope === "SHARED" && user.role !== "ADMIN")
      throw new ApiError("Administrator access is required.", "FORBIDDEN", 403);
    return;
  }
  const document = requireDocument(library, change.documentId);
  switch (change.kind) {
    case "create":
      validateAnnotation(change.annotation, document);
      break;
    case "edit": {
      const note = requireAnnotation(library, change.annotationId);
      if (note.rowVersion !== change.input.rowVersion)
        throw new ApiError(
          "This note changed. Review it before retrying.",
          "VERSION_CONFLICT",
          409,
        );
      validateAnnotation({ ...note, ...change.input }, document);
      break;
    }
    case "remove":
      requireAnnotation(library, change.annotationId);
      break;
    case "progress":
      validatePage(change.page, document);
      break;
    case "rename":
    case "delete":
      if (document.scope !== "PERSONAL" || document.uploadedBy !== user.id)
        throw new ApiError(
          "Only your own PDFs can be changed here.",
          "FORBIDDEN",
          403,
        );
      if (change.kind === "rename") validateTitle(change.title);
  }
}

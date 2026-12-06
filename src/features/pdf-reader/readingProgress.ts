import type { Query, QueryClient } from "@tanstack/react-query";
import { api, ApiError } from "../../shared/api";
import type { StudyDocument } from "../../shared/types";

interface PendingProgress {
  page: number;
  done?: Promise<void>;
}

// A cached document belongs to one account and survives reader navigation.
// Clearing the session removes that query, invalidating its queued writes.
const pending = new WeakMap<Query, PendingProgress>();

function lostDocumentAccess(error: unknown) {
  return error instanceof ApiError && [401, 403, 404].includes(error.status);
}

export function pendingReadingPage(query: Query | undefined) {
  return query && pending.get(query)?.page;
}

export function saveReadingPage(
  client: QueryClient,
  query: Query,
  documentId: string,
  page: number,
): Promise<void> {
  const previous = pending.get(query);
  if (previous?.page === page && previous.done) return previous.done;
  const document = client.getQueryData<StudyDocument>(query.queryKey);
  if (!previous && document?.lastPage === page) return Promise.resolve();

  const isCurrentDocument = () =>
    client.getQueryCache().get(query.queryHash) === query;
  const write = async () => {
    if (pending.get(query) !== next || !isCurrentDocument()) return;
    await api.saveProgress(documentId, page);
    if (!isCurrentDocument()) return;
    client.setQueryData<StudyDocument>(query.queryKey, (document) =>
      document ? { ...document, lastPage: page } : undefined,
    );
    void client.invalidateQueries({ queryKey: ["documents"] });
  };

  // Wait for the in-flight write even if it fails. Intermediate pages that
  // were superseded before reaching the transport can be skipped.
  const ready = previous?.done?.catch((error: unknown) => {
    if (lostDocumentAccess(error)) throw error;
  }) ?? Promise.resolve();
  const next: PendingProgress = { page };
  next.done = ready.then(write).then(
    () => {
      if (pending.get(query) === next) pending.delete(query);
    },
    (error: unknown) => {
      // A network error can follow a successful commit. Keep the user's page
      // for retry or reopening and treat the cached lastPage as unconfirmed.
      next.done = undefined;
      if (lostDocumentAccess(error) && pending.get(query) === next) {
        pending.delete(query);
      }
      throw error;
    },
  );
  pending.set(query, next);
  return next.done;
}

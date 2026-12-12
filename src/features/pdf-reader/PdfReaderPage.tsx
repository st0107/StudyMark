import { PageHeading } from "../../app/routes/PageHeading";
import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { FileWarning, Highlighter, LoaderCircle } from "lucide-react";
import { api, ApiError, errorMessage, isMockApi } from "../../shared/api";
import type {
  Annotation,
  CreateAnnotationInput,
  HighlightColor,
  StudyDocument,
} from "../../shared/types";
import { useAuth } from "../auth/AuthProvider";
import { NotesSidebar } from "../annotations/NotesSidebar";
import {
  annotationDraftsById,
  discardDocumentDrafts,
  openNoteDraft,
  loadAnnotations,
  useNoteDrafts,
} from "../annotations/noteDrafts";
import { PdfToolbar } from "./PdfToolbar";
import { PdfViewport } from "./PdfViewport";
import { SelectionToolbar } from "./SelectionToolbar";
import { OfflineSyncStatus } from "../pwa/OfflineSyncStatus";
import type { PdfSelection } from "./pdfAnchorAdapter";
import { pendingReadingPage, saveReadingPage } from "./readingProgress";
import "./reader.css";

export default function PdfReaderPage() {
  return (
    <section className="reader-page">
      {!isMockApi && <OfflineSyncStatus />}
      <PdfReaderContents />
    </section>
  );
}

function PdfReaderContents() {
  const { documentId = "" } = useParams();
  const { user } = useAuth();
  const client = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [zoom, setZoom] = useState(1);
  const [pageCount, setPageCount] = useState(0);
  const [navigationKey, setNavigationKey] = useState(0);
  const [notesOpen, setNotesOpen] = useState(() => window.innerWidth >= 1100);
  const notesToggle = useRef<HTMLButtonElement>(null);
  const clipTrigger = useRef<HTMLButtonElement>(null);
  const [clipRequest, setClipRequest] = useState<{ ids: string[] }>();
  const [selection, setSelection] = useState<PdfSelection | null>(null);
  const drafts = useNoteDrafts(user?.id).filter(
    (item) => item.documentId === documentId,
  );
  const draft = drafts.find((item) => !item.annotationId);
  const edits = annotationDraftsById(drafts);
  const [selectionError, setSelectionError] = useState("");
  const [progressError, setProgressError] = useState("");
  const [progressRetry, setProgressRetry] = useState(0);
  const [saveStatus, setSaveStatus] = useState<"idle" | "saved" | "failed">(
    "idle",
  );
  const documentKey = ["document", user?.id, documentId];
  const details = useQuery({
    queryKey: documentKey,
    queryFn: async ({ queryKey }) => {
      const before = client.getQueryData<StudyDocument>(queryKey);
      const fetched = await api.getDocument(documentId);
      const current = client.getQueryData<StudyDocument>(queryKey);
      // A progress write may have committed since this metadata request began.
      return current && current !== before
        ? { ...fetched, lastPage: current.lastPage }
        : fetched;
    },
  });
  const content = useQuery({
    queryKey: ["document-content", user?.id, documentId],
    queryFn: () => api.getDocumentContent(documentId),
    enabled: Boolean(details.data),
    staleTime: Infinity,
  });
  const annotations = useQuery({
    queryKey: ["annotations", user?.id, documentId],
    queryFn: () =>
      loadAnnotations(user?.id, () => api.listAnnotations(documentId), documentId),
    enabled: Boolean(details.data),
  });
  const documentQuery = client.getQueryCache().find({ queryKey: documentKey });
  const maxPages = pageCount || details.data?.pageCount || 1;
  const requestedPage =
    Number(params.get("page")) ||
    pendingReadingPage(documentQuery) ||
    details.data?.lastPage ||
    1;
  const page = Math.min(maxPages, Math.max(1, Math.floor(requestedPage)));
  const activeId = params.get("annotation") ?? undefined;
  const documentReady = Boolean(details.data && content.data);
  useEffect(() => {
    const accessDenied = [details.error, content.error, annotations.error].some(
      (error) => error instanceof ApiError && (error.status === 403 || error.status === 404),
    );
    if (user && accessDenied) discardDocumentDrafts(user.id, documentId);
  }, [annotations.error, content.error, details.error, documentId, user]);
  const updatePageCount = useCallback(
    (count: number) => setPageCount(count),
    [],
  );

  const refreshAnnotations = useCallback(async () => {
    setSaveStatus("saved");
    await Promise.all([
      client.invalidateQueries({
        queryKey: ["annotations", user?.id, documentId],
      }),
      client.invalidateQueries({ queryKey: ["all-annotations"] }),
      client.invalidateQueries({ queryKey: ["documents"] }),
    ]);
  }, [client, documentId, user?.id]);
  const onSaveError = async (error: unknown) => {
    setSaveStatus("failed");
    if (error instanceof ApiError && error.code === "VERSION_CONFLICT") {
      // Refresh the version while keeping the editor's draft so the user can retry.
      await client.invalidateQueries({
        queryKey: ["annotations", user?.id, documentId],
      });
    }
  };
  const create = useMutation({
    mutationFn: (input: CreateAnnotationInput) =>
      api.createAnnotation(documentId, input),
    onSuccess: refreshAnnotations,
    onError: onSaveError,
  });
  const update = useMutation({
    mutationFn: ({
      annotation,
      noteText,
      color,
    }: {
      annotation: Annotation;
      noteText: string;
      color: HighlightColor;
    }) =>
      api.updateAnnotation(annotation.id, {
        rowVersion: annotation.rowVersion,
        noteText,
        ...(annotation.type === "HIGHLIGHT" ? { color } : {}),
      }),
    onSuccess: refreshAnnotations,
    onError: onSaveError,
  });
  const remove = useMutation({
    mutationFn: (annotation: Annotation) => api.deleteAnnotation(annotation.id),
    onSuccess: refreshAnnotations,
    onError: onSaveError,
  });

  useEffect(() => {
    if (!documentReady || !documentQuery) return;
    let cancelled = false;
    saveReadingPage(client, documentQuery, documentId, page)
      .then(() => {
        if (!cancelled) setProgressError("");
      })
      .catch((error: unknown) => {
        if (!cancelled) setProgressError(errorMessage(error));
      });
    return () => {
      cancelled = true;
    };
  }, [documentId, page, documentReady, progressRetry, client, documentQuery]);

  useEffect(() => {
    if (documentReady && !params.has("page")) {
      const resumed = new URLSearchParams(params);
      resumed.set("page", String(page));
      setParams(resumed, { replace: true });
    }
  }, [documentReady, page, params, setParams]);

  const clearSelection = () => {
    setSelection(null);
    setSelectionError("");
    window.getSelection()?.removeAllRanges();
  };
  const clearClipRequest = useCallback(() => {
    setClipRequest(undefined);
    clipTrigger.current = null;
  }, []);
  const openClipNotes = (notes: Annotation[], trigger: HTMLButtonElement) => {
    clearSelection();
    clipTrigger.current = trigger;
    setClipRequest({ ids: notes.map((note) => note.id) });
    setNotesOpen(true);
  };
  const navigate = (nextPage: number, annotationId?: string) => {
    clearClipRequest();
    clearSelection();
    setNavigationKey((value) => value + 1);
    setParams(
      {
        page: String(Math.min(maxPages, Math.max(1, nextPage))),
        ...(annotationId ? { annotation: annotationId } : {}),
      },
      { replace: true },
    );
  };
  const addPageNote = () => {
    clearClipRequest();
    setNotesOpen(true);
    if (user) openNoteDraft({ userId: user.id, documentId, pageNumber: page });
    clearSelection();
  };
  const saveDraft = async (noteText: string, color: HighlightColor) => {
    if (!draft) return;
    await create.mutateAsync(
      draft.selection
        ? {
            type: "HIGHLIGHT",
            pageNumber: draft.pageNumber,
            selectedText: draft.selection.text,
            anchor: draft.selection.anchor,
            color,
            noteText,
          }
        : { type: "PAGE_NOTE", pageNumber: draft.pageNumber, noteText },
    );
    setSelection(null);
    window.getSelection()?.removeAllRanges();
  };
  const saveHighlight = async (color: HighlightColor) => {
    if (!selection) return;
    setSelectionError("");
    try {
      await create.mutateAsync({
        type: "HIGHLIGHT",
        pageNumber: selection.anchor.pageNumber,
        selectedText: selection.text,
        anchor: selection.anchor,
        color,
      });
      setSelection(null);
      window.getSelection()?.removeAllRanges();
    } catch (error) {
      setSelectionError(errorMessage(error));
    }
  };

  if (details.isError || content.isError)
    return (
      <div className="empty-state reader-unavailable" role="alert">
        <FileWarning size={38} />
        <PageHeading>This document is unavailable</PageHeading>
        <p>{errorMessage(details.error ?? content.error)}</p>
        <div>
          <button
            className="btn btn-secondary"
            onClick={() => {
              void details.refetch();
              void content.refetch();
            }}
          >
            Try again
          </button>
          <Link className="btn btn-primary" to="/library">
            Back to library
          </Link>
        </div>
      </div>
    );
  if (!details.data || !content.data)
    return (
      <div className="reader-initial-loading" role="status">
        <LoaderCircle className="spin" size={26} />
        <p>Opening your study material…</p>
      </div>
    );
  return (
    <>
      <PdfToolbar
        title={details.data.title}
        scope={details.data.scope}
        page={page}
        pageCount={maxPages}
        zoom={zoom}
        onPageChange={navigate}
        onZoomChange={(value) => {
          setZoom(value);
          setSelection(null);
          window.getSelection()?.removeAllRanges();
        }}
        onToggleNotes={() => {
          clearClipRequest();
          setNotesOpen((open) => !open);
        }}
        notesToggle={notesToggle}
        notesOpen={notesOpen}
        onAddNote={addPageNote}
        saving={create.isPending || update.isPending || remove.isPending}
        savedLabel={
          saveStatus === "failed"
            ? "Save failed · retry in your note"
            : draft
              ? "Unsaved note"
              : saveStatus === "saved"
                ? isMockApi
                  ? "Last change saved locally"
                  : "Last change saved"
                : "Ready to annotate"
        }
      />
      <div className="reader-study-tip">
        <Highlighter size={14} />
        <span className="reader-tip-pointer">
          Select a passage to highlight it or add a private note.
        </span>
        <span className="reader-tip-touch">
          Touch and hold a word, then drag to select a passage.
        </span>
        <span className="reader-tip-right">
          A little more understanding, one page at a time.
        </span>
      </div>
      {progressError && (
        <div className="reader-progress-error" role="alert">
          Reading position wasn’t saved. {progressError}{" "}
          <button onClick={() => setProgressRetry((value) => value + 1)}>
            Retry
          </button>
        </div>
      )}
      <div className={`reader-workspace ${notesOpen ? "with-notes" : ""}`}>
        <div className="reader-document">
          <PdfViewport
            blob={content.data}
            pageNumber={page}
            zoom={zoom}
            contentVersion={details.data.contentVersion}
            annotations={annotations.data ?? []}
            activeId={activeId}
            onPageCount={updatePageCount}
            onOpenNotes={openClipNotes}
            navigationKey={navigationKey}
            onVisiblePageChange={(nextPage) => {
              setParams({ page: String(nextPage) }, { replace: true });
            }}
            selection={selection}
            onSelection={(next) => {
              setSelection(next);
              setSelectionError("");
            }}
          />
          {selection && (
            <SelectionToolbar
              selection={selection}
              onHighlight={(color) => void saveHighlight(color)}
              onNote={() => {
                clearClipRequest();
                if (user) {
                  openNoteDraft({
                    userId: user.id,
                    documentId,
                    pageNumber: selection.anchor.pageNumber,
                    selection,
                  });
                }
                setNotesOpen(true);
                clearSelection();
              }}
              onClose={() => {
                setSelection(null);
                window.getSelection()?.removeAllRanges();
              }}
              pending={create.isPending}
              error={selectionError}
            />
          )}
        </div>
        <NotesSidebar
          hidden={!notesOpen}
          annotations={annotations.data ?? []}
          page={draft?.pageNumber ?? page}
          activeId={activeId}
          clipRequest={clipRequest}
          onClearClipRequest={clearClipRequest}
          draft={draft}
          edits={edits}
          loading={annotations.isPending}
          error={annotations.isError ? errorMessage(annotations.error) : ""}
          onRetry={() => void annotations.refetch()}
          onClose={() => {
            setNotesOpen(false);
            const returnTo = clipTrigger.current?.isConnected
              ? clipTrigger.current
              : notesToggle.current;
            clearClipRequest();
            returnTo?.focus({ preventScroll: true });
          }}
          onAddNote={addPageNote}
          onSaveDraft={saveDraft}
          onNavigate={(annotation) =>
            navigate(annotation.pageNumber, annotation.id)
          }
          onUpdate={async (annotation, noteText, color) => {
            await update.mutateAsync({ annotation, noteText, color });
          }}
          onDelete={async (annotation) => {
            await remove.mutateAsync(annotation);
          }}
        />
      </div>
    </>
  );
}

import type {
  Annotation,
  CreateAnnotationInput,
  ListDocumentsInput,
  StudyDocument,
  StudyMarkApi,
  User,
} from "../types";
import { ApiError, errorMessage } from "./errors";
import { baseUrl, createHttpApi } from "./http";
import { studyDatabase } from "./indexedDb";
import {
  applyChange,
  checkChange,
  currentLibrary,
  emptyCache,
  enqueueChange,
  forgetDocument,
  localId,
  requireAnnotation,
  requireDocument,
  type AccountCache,
  type Change,
  type ChangePayload,
} from "./offlineChanges";
import { MAX_PDF_PAGES, validatePdfFile, validateTitle } from "./validation";

interface Session {
  user: User;
  revision: string;
}
type Reply = StudyDocument | Annotation | void;
const networkFailure = (e: unknown) =>
  e instanceof ApiError && e.code === "NETWORK_ERROR";
const unavailable = () =>
  new ApiError("Connect to the internet to use this action.", "OFFLINE", 0);
const changedSession = () =>
  new ApiError(
    "Your session changed. Sign in to continue.",
    "SESSION_CHANGED",
    401,
  );

export function createOfflineClient(
  namespace = new URL(baseUrl, window.location.origin + "/").href,
  transport = createHttpApi,
) {
  const database = studyDatabase<AccountCache>(
    "studymark-offline-v1:" + namespace,
  );
  const sessionKey = "studymark.http.session:" + namespace;
  const changeKey = "studymark.http.changes:" + namespace;
  const remote = transport();
  let active: Session | null = null;
  let authRequest = 0;

  function savedSession(): Session | null {
    const value = localStorage.getItem(sessionKey);
    if (!value) return null;
    try {
      const cached = JSON.parse(value) as Session | null;
      return cached?.user?.id && cached.revision ? cached : null;
    } catch {
      return null;
    }
  }
  function remember(user: User | null, force = false) {
    const previous = savedSession();
    if (user) {
      const revision =
        !force && previous?.user.id === user.id
          ? previous.revision
          : crypto.randomUUID();
      const { id, email, displayName, role } = user;
      active = { user: { id, email, displayName, role }, revision };
      localStorage.setItem(sessionKey, JSON.stringify(active));
    } else {
      active = null;
      localStorage.removeItem(sessionKey);
    }
    return user;
  }
  function check(owner: Session) {
    if (
      owner.revision !== active?.revision ||
      owner.revision !== savedSession()?.revision
    )
      throw changedSession();
  }
  function owner() {
    if (!active) throw changedSession();
    check(active);
    return active;
  }
  function announce(key = changeKey, reason = "pending") {
    if (key === changeKey)
      localStorage.setItem(key, reason + ":" + crypto.randomUUID());
    window.dispatchEvent(new Event(key));
  }
  async function snapshot(who: Session) {
    const state = await database.state(who.user.id);
    check(who);
    return state ?? emptyCache();
  }
  async function commit<T>(
    who: Session,
    fn: (s: AccountCache, files: IDBObjectStore) => T,
  ) {
    const result = await database.write(who.user.id, (existing, files) => {
      check(who);
      const state = existing ?? emptyCache();
      return { state, result: fn(state, files) };
    });
    check(who);
    return result;
  }
  function apiFor(who: Session, key?: string) {
    check(who);
    const headers: Record<string, string> = {
      "X-StudyMark-Account": who.user.id,
    };
    if (key) headers["Idempotency-Key"] = key;
    return transport(headers);
  }
  function expire(who: Session) {
    check(who);
    remember(null);
    announce(sessionKey);
  }
  async function readRemote<T>(
    who: Session,
    read: () => Promise<T>,
    documentId?: string,
  ) {
    if (!navigator.onLine) return undefined;
    try {
      const value = await read();
      check(who);
      return value;
    } catch (error) {
      check(who);
      if (networkFailure(error)) return undefined;
      if (error instanceof ApiError && error.status === 401) expire(who);
      if (
        documentId &&
        error instanceof ApiError &&
        [403, 404].includes(error.status)
      ) {
        await commit(who, (state, files) => {
          forgetDocument(state, documentId);
          files.delete([who.user.id, documentId]);
          state.revision++;
        });
      }
      throw error;
    }
  }
  function cacheDocument(
    state: AccountCache,
    files: IDBObjectStore,
    who: Session,
    document: StudyDocument,
  ) {
    if (document.scope === "PERSONAL" && document.uploadedBy !== who.user.id)
      throw changedSession();
    const id = localId(state.documentIds, document.id);
    const old = state.documents.get(id);
    if (old && old.contentVersion !== document.contentVersion)
      files.delete([who.user.id, id]);
    state.documents.set(id, { ...document, id });
  }
  function cacheAnnotation(
    state: AccountCache,
    who: Session,
    annotation: Annotation,
  ) {
    if (annotation.userId !== who.user.id) throw changedSession();
    const id = localId(state.annotationIds, annotation.id);
    state.annotations.set(id, {
      ...annotation,
      id,
      documentId: localId(state.documentIds, annotation.documentId),
    });
  }
  async function listDocuments(input: ListDocumentsInput, admin = false) {
    const who = owner();
    if (admin && who.user.role !== "ADMIN")
      throw new ApiError("Administrator access is required.", "FORBIDDEN", 403);
    let state = await snapshot(who);
    const scopeMatches = (d: StudyDocument) =>
      d.scope === input.scope &&
      (admin || d.scope === "PERSONAL" || d.status === "PUBLISHED");
    if (
      !state.pending.some(
        (p) => p.kind === "upload" && scopeMatches(p.document),
      )
    ) {
      const list = await readRemote(who, () =>
        admin
          ? apiFor(who).listAdminDocuments()
          : apiFor(who).listDocuments({ scope: input.scope }),
      );
      if (list)
        state = await commit(who, (s, files) => {
          if (s.revision !== state.revision) return s;
          const ids = new Set(list.map((d) => localId(s.documentIds, d.id)));
          for (const [id, doc] of s.documents) {
            if (scopeMatches(doc) && !ids.has(id)) {
              forgetDocument(s, id);
              files.delete([who.user.id, id]);
            }
          }
          for (const d of list) cacheDocument(s, files, who, d);
          return s;
        });
    }
    const search = input.search?.trim().toLowerCase() ?? "";
    return [...currentLibrary(state).documents.values()]
      .filter(
        (d) =>
          scopeMatches(d) &&
          (!input.subject ||
            input.subject === "All subjects" ||
            d.subject === input.subject) &&
          [d.title, d.description, d.subject]
            .join(" ")
            .toLowerCase()
            .includes(search),
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async function perform(
    who: Session,
    state: AccountCache,
    change: Change,
    file?: Blob,
  ): Promise<Reply> {
    const api = apiFor(who, change.key);
    const doc = state.documentIds.get(change.documentId) ?? change.documentId;
    switch (change.kind) {
      case "upload": {
        const blob =
          file ?? (await database.file([who.user.id, change.documentId]));
        check(who);
        if (!blob)
          throw new ApiError(
            "The saved PDF file is missing.",
            "FILE_MISSING",
            422,
          );
        const d = change.document;
        return api.uploadDocument({
          file: new File([blob], change.filename, { type: "application/pdf" }),
          scope: d.scope,
          title: d.title,
          subject: d.subject,
          pageCount: d.pageCount,
        });
      }
      case "create": {
        const a = change.annotation;
        const input: CreateAnnotationInput = {
          type: a.type,
          pageNumber: a.pageNumber,
          noteText: a.noteText,
        };
        if (a.type === "HIGHLIGHT")
          Object.assign(input, {
            selectedText: a.selectedText,
            anchor: a.anchor,
            color: a.color,
          });
        return api.createAnnotation(doc, input);
      }
      case "edit":
        return api.updateAnnotation(
          state.annotationIds.get(change.annotationId) ?? change.annotationId,
          change.input,
        );
      case "remove":
        return api.deleteAnnotation(
          state.annotationIds.get(change.annotationId) ?? change.annotationId,
        );
      case "rename":
        return api.renameDocument(doc, change.title);
      case "delete":
        return api.deleteDocument(doc);
      case "progress":
        return api.saveProgress(doc, change.page);
    }
  }

  function acknowledge(
    s: AccountCache,
    files: IDBObjectStore,
    who: Session,
    change: Change,
    reply: Reply,
    directFile?: Blob,
  ) {
    applyChange(s, change);
    if (reply && "contentVersion" in reply) {
      if (reply.scope === "PERSONAL" && reply.uploadedBy !== who.user.id)
        throw changedSession();
      if (reply.id !== change.documentId)
        s.documentIds.set(change.documentId, reply.id);
      if (change.kind === "upload") {
        // The backend inspected these exact bytes. New offline highlights can use its version.
        for (const next of s.pending) {
          if (
            next.documentId === change.documentId &&
            next.kind === "create" &&
            next.annotation.anchor
          )
            next.annotation.anchor.documentContentVersion =
              reply.contentVersion;
        }
        if (directFile) files.put(directFile, [who.user.id, change.documentId]);
      }
      s.documents.set(change.documentId, { ...reply, id: change.documentId });
    }
    if (
      reply &&
      "rowVersion" in reply &&
      (change.kind === "create" || change.kind === "edit")
    ) {
      if (reply.userId !== who.user.id) throw changedSession();
      const id =
        change.kind === "create" ? change.annotation.id : change.annotationId;
      if (reply.id !== id) s.annotationIds.set(id, reply.id);
      const difference =
        reply.rowVersion -
        (change.kind === "create"
          ? change.annotation.rowVersion
          : change.input.rowVersion + 1);
      for (const later of s.pending) {
        if (later.kind === "edit" && later.annotationId === id)
          later.input.rowVersion += difference;
      }
      s.annotations.set(id, { ...reply, id, documentId: change.documentId });
    }
    if (change.kind === "delete")
      files.delete([who.user.id, change.documentId]);
    s.revision++;
  }
  async function documentState(who: Session, key: string) {
    const state = await snapshot(who);
    const id = localId(state.documentIds, key);
    if (!navigator.onLine || currentLibrary(state).documents.has(id))
      return state;
    await api.getDocument(id);
    return snapshot(who);
  }
  async function editedAnnotation(who: Session, key: string) {
    let state = await snapshot(who);
    const id = localId(state.annotationIds, key);
    if (navigator.onLine && !currentLibrary(state).annotations.has(id)) {
      await api.getAllAnnotations();
      state = await snapshot(who);
    }
    return requireAnnotation(currentLibrary(state), id);
  }
  async function save(who: Session, payload: ChangePayload, file?: Blob) {
    const change: Change = {
      ...payload,
      key: crypto.randomUUID(),
      time: new Date().toISOString(),
    };
    const state =
      change.kind === "upload"
        ? await snapshot(who)
        : await documentState(who, change.documentId);
    checkChange(currentLibrary(state), change, who.user);
    if (
      navigator.onLine &&
      !state.pending.some((p) => p.documentId === change.documentId)
    ) {
      let reply: Reply;
      try {
        reply = await perform(who, state, change, file);
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) expire(who);
        if (!networkFailure(error)) throw error;
        change.attempted = true;
        return enqueue();
      }
      // Preserve ordinary server IDs for an online creation. Locally issued IDs
      // need aliases only after the UI has actually used them offline.
      if (change.kind === "upload" && reply && "contentVersion" in reply) {
        change.documentId = reply.id;
        change.document.id = reply.id;
      }
      if (change.kind === "create" && reply && "rowVersion" in reply)
        change.annotation.id = reply.id;
      return commit(who, (s, files) => {
        acknowledge(s, files, who, change, reply, file);
        return { library: currentLibrary(s), change };
      });
    }
    return enqueue();

    async function enqueue() {
      const result = await commit(who, (s, files) => {
        enqueueChange(s, change, files, who.user, file);
        return { library: currentLibrary(s), change };
      });
      announce();
      return result;
    }
  }

  async function authenticate(call: () => Promise<User>) {
    if (!navigator.onLine) throw unavailable();
    const request = ++authRequest;
    const user = await call();
    if (request !== authRequest) throw changedSession();
    remember(user, true);
    return user;
  }

  const api: StudyMarkApi = {
    async getSession() {
      const request = ++authRequest;
      const initial = localStorage.getItem(sessionKey);
      if (navigator.onLine) {
        try {
          const user = await remote.getSession();
          if (
            request !== authRequest ||
            initial !== localStorage.getItem(sessionKey)
          )
            throw changedSession();
          return remember(user);
        } catch (error) {
          if (!networkFailure(error)) throw error;
        }
      }
      if (request !== authRequest) throw changedSession();
      active = savedSession();
      return active?.user ?? null;
    },
    login: (input) => authenticate(() => remote.login(input)),
    register: (input) => authenticate(() => remote.register(input)),
    async logout() {
      const who = owner();
      if (!navigator.onLine) throw unavailable();
      await apiFor(who).logout();
      check(who);
      ++authRequest;
      remember(null);
    },
    async updateProfile(input) {
      const who = owner();
      if (!navigator.onLine) throw unavailable();
      const user = await apiFor(who).updateProfile(input);
      check(who);
      remember(user);
      return user;
    },
    listDocuments,
    listAdminDocuments: () => listDocuments({ scope: "SHARED" }, true),
    async getDocument(key) {
      const who = owner();
      let state = await snapshot(who);
      const id = localId(state.documentIds, key);
      if (
        !state.pending.some((p) => p.documentId === id && p.kind === "upload")
      ) {
        const doc = await readRemote(
          who,
          () => apiFor(who).getDocument(state.documentIds.get(id) ?? id),
          id,
        );
        if (doc)
          state = await commit(who, (s, files) => {
            if (
              s.revision === state.revision ||
              (!s.documents.has(id) && !state.documents.has(id))
            )
              cacheDocument(s, files, who, doc);
            return s;
          });
      }
      return requireDocument(currentLibrary(state), id);
    },
    async getDocumentContent(key) {
      const who = owner();
      const state = await documentState(who, key);
      const id = localId(state.documentIds, key);
      const doc = requireDocument(currentLibrary(state), id);
      if (
        !state.pending.some((p) => p.kind === "upload" && p.documentId === id)
      ) {
        const blob = await readRemote(
          who,
          () => apiFor(who).getDocumentContent(state.documentIds.get(id) ?? id),
          id,
        );
        if (blob) {
          await commit(who, (s, files) => {
            if (s.documents.get(id)?.contentVersion !== doc.contentVersion)
              throw new ApiError(
                "This PDF changed. Reopen it to continue.",
                "DOCUMENT_CHANGED",
                409,
              );
            files.put(blob, [who.user.id, id]);
          });
          return blob;
        }
      }
      const blob = await database.file([who.user.id, id]);
      check(who);
      if (!blob)
        throw new ApiError(
          "Open this PDF online once to read it offline.",
          "PDF_NOT_DOWNLOADED",
          0,
        );
      return blob;
    },
    async uploadDocument(input) {
      const who = owner();
      await validatePdfFile(input.file);
      if (
        !Number.isInteger(input.pageCount) ||
        input.pageCount < 1 ||
        input.pageCount > MAX_PDF_PAGES
      )
        throw new ApiError(
          "PDFs must contain between 1 and 1000 pages.",
          "UNSUPPORTED_PDF",
          400,
        );
      const id = crypto.randomUUID(),
        time = new Date().toISOString();
      const scope = input.scope ?? "PERSONAL";
      const document: StudyDocument = {
        id,
        title: validateTitle(input.title),
        subject: input.subject.trim() || "General",
        description: "",
        scope,
        status: scope === "PERSONAL" ? "ACTIVE" : "DRAFT",
        uploadedBy: who.user.id,
        pageCount: input.pageCount,
        sizeBytes: input.file.size,
        contentVersion: 1,
        lastPage: 0,
        annotationCount: 0,
        createdAt: time,
        updatedAt: time,
      };
      const result = await save(
        who,
        { kind: "upload", documentId: id, document, filename: input.file.name },
        input.file,
      );
      return requireDocument(result.library, result.change.documentId);
    },
    async renameDocument(key, title) {
      const who = owner(),
        id = localId((await snapshot(who)).documentIds, key);
      const { library } = await save(who, {
        kind: "rename",
        documentId: id,
        title: validateTitle(title),
      });
      return requireDocument(library, id);
    },
    async deleteDocument(key) {
      const who = owner(),
        id = localId((await snapshot(who)).documentIds, key);
      await save(who, { kind: "delete", documentId: id });
    },
    async setPublication(key, status) {
      const who = owner(),
        state = await snapshot(who);
      const id = localId(state.documentIds, key);
      if (!navigator.onLine || state.pending.some((p) => p.documentId === id))
        throw new ApiError(
          "Connect and finish syncing this PDF before publishing.",
          "SYNC_REQUIRED",
          409,
        );
      const doc = await apiFor(who).setPublication(
        state.documentIds.get(id) ?? id,
        status,
      );
      return commit(who, (s, files) => {
        cacheDocument(s, files, who, doc);
        s.revision++;
        return requireDocument(s, id);
      });
    },
    async listAnnotations(key) {
      const who = owner();
      let state = await documentState(who, key);
      const id = localId(state.documentIds, key);
      requireDocument(currentLibrary(state), id);
      if (!state.pending.some((p) => p.documentId === id)) {
        const list = await readRemote(
          who,
          () => apiFor(who).listAnnotations(state.documentIds.get(id) ?? id),
          id,
        );
        if (list)
          state = await commit(who, (s) => {
            if (s.revision === state.revision) {
              for (const [key, a] of s.annotations)
                if (a.documentId === id) s.annotations.delete(key);
              for (const a of list) cacheAnnotation(s, who, a);
            }
            return s;
          });
      }
      return [...currentLibrary(state).annotations.values()]
        .filter((a) => a.documentId === id)
        .sort(
          (a, b) =>
            a.pageNumber - b.pageNumber ||
            a.createdAt.localeCompare(b.createdAt),
        );
    },
    async getAllAnnotations() {
      const who = owner();
      let state = await snapshot(who);
      if (!state.pending.length) {
        const list = await readRemote(who, () =>
          apiFor(who).getAllAnnotations(),
        );
        if (list)
          state = await commit(who, (s, files) => {
            if (s.revision === state.revision) {
              s.annotations.clear();
              for (const { document, ...a } of list) {
                cacheDocument(s, files, who, document);
                cacheAnnotation(s, who, a);
              }
            }
            return s;
          });
      }
      const library = currentLibrary(state);
      return [...library.annotations.values()]
        .flatMap((a) => {
          const document = library.documents.get(a.documentId);
          return document ? [{ ...a, document }] : [];
        })
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },
    async createAnnotation(key, input) {
      const who = owner(),
        state = await snapshot(who);
      const documentId = localId(state.documentIds, key);
      const time = new Date().toISOString(),
        id = crypto.randomUUID();
      const annotation: Annotation = {
        id,
        userId: who.user.id,
        documentId,
        type: input.type,
        selectedText: input.selectedText ?? null,
        anchor: input.anchor ?? null,
        color: input.color ?? null,
        pageNumber: input.pageNumber,
        noteText: input.noteText?.trim() ?? "",
        rowVersion: 1,
        createdAt: time,
        updatedAt: time,
      };
      const { library } = await save(who, {
        kind: "create",
        documentId,
        annotation,
      });
      return requireAnnotation(library, annotation.id);
    },
    async updateAnnotation(key, input) {
      const who = owner(),
        a = await editedAnnotation(who, key);
      const id = a.id;
      const { library } = await save(who, {
        kind: "edit",
        documentId: a.documentId,
        annotationId: id,
        input,
      });
      return requireAnnotation(library, id);
    },
    async deleteAnnotation(key) {
      const who = owner(),
        a = await editedAnnotation(who, key);
      const id = a.id;
      await save(who, {
        kind: "remove",
        documentId: a.documentId,
        annotationId: id,
      });
    },
    async saveProgress(key, page) {
      const who = owner(),
        id = localId((await snapshot(who)).documentIds, key);
      await save(who, { kind: "progress", documentId: id, page });
    },
  };

  async function drain(who: Session) {
    let synced = 0;
    while (navigator.onLine) {
      const state = await snapshot(who);
      const blocked = new Set<string>();
      const candidate = state.pending.find((change) => {
        if (change.error) blocked.add(change.documentId);
        return !blocked.has(change.documentId);
      });
      if (!candidate) break;
      // Cookies are shared between tabs. Recheck the principal before replay and
      // require the server to check the expected account on the mutation itself.
      const session = await remote.getSession();
      check(who);
      if (session?.id !== who.user.id) {
        remember(session, true);
        announce(sessionKey);
        throw changedSession();
      }
      // Mark the exact payload as attempted before sending. Another tab can
      // still cancel or rename an entirely local upload until this transaction.
      const claimed = await commit(who, (s) => {
        const change = s.pending.find((p) => p.key === candidate.key);
        if (!change || change.error) return undefined;
        change.attempted = true;
        return { state: s, change };
      });
      if (!claimed) continue;
      const next = claimed.change;
      let reply: Reply;
      try {
        reply = await perform(who, claimed.state, next);
      } catch (error) {
        if (
          !(error instanceof ApiError) ||
          networkFailure(error) ||
          error.status >= 500 ||
          [408, 429].includes(error.status)
        )
          throw error;
        if (error.status === 401) {
          expire(who);
          throw error;
        }
        let conflict: Annotation | undefined;
        if (next.kind === "edit" && error.code === "VERSION_CONFLICT") {
          const doc = state.documentIds.get(next.documentId) ?? next.documentId;
          const id =
            state.annotationIds.get(next.annotationId) ?? next.annotationId;
          const notes = await apiFor(who).listAnnotations(doc);
          conflict = notes.find((a) => a.id === id && a.userId === who.user.id);
        }
        await commit(who, (s) => {
          const job = s.pending.find((p) => p.key === next.key);
          if (job) {
            job.error = errorMessage(error);
            if (job.kind === "edit" && conflict) {
              job.conflict = conflict;
              cacheAnnotation(s, who, conflict);
            }
          }
        });
        continue;
      }
      await commit(who, (s, files) => {
        const index = s.pending.findIndex((p) => p.key === next.key);
        if (index < 0) return; // Another tab already recorded this idempotent response.
        s.pending.splice(index, 1);
        acknowledge(s, files, who, next, reply);
      });
      synced++;
    }
    if (synced) announce(changeKey, "synced");
    return synced;
  }

  let flight: { revision: string; promise: Promise<number> } | undefined;
  function sync() {
    const who = owner();
    if (flight?.revision === who.revision) return flight.promise;
    const run = () => drain(who);
    const start = async () =>
      navigator.locks
        ? await navigator.locks.request(changeKey + ":" + who.user.id, run)
        : run();
    const promise = start().finally(() => {
      if (flight?.promise === promise) flight = undefined;
    });
    flight = { revision: who.revision, promise };
    return promise;
  }
  async function status(userId: string) {
    const who = owner();
    if (who.user.id !== userId) throw changedSession();
    const state = await snapshot(who);
    const failed = state.pending.find((p) => p.error);
    const conflict =
      failed?.kind === "edit" && failed.conflict
        ? {
            key: failed.key,
            server: failed.conflict.noteText,
            local:
              currentLibrary(state).annotations.get(failed.annotationId)
                ?.noteText ?? "",
          }
        : undefined;
    return {
      count: state.pending.length,
      error: failed?.error ?? "",
      conflict,
    };
  }
  async function retry() {
    const who = owner();
    await commit(who, (s) => {
      for (const job of s.pending)
        if (!(job.kind === "edit" && job.conflict)) delete job.error;
    });
    announce();
  }
  async function resolveConflict(key: string, keepLocal: boolean) {
    const who = owner();
    await commit(who, (state) => {
      const job = state.pending.find((p) => p.key === key);
      if (job?.kind !== "edit" || !job.conflict) return;
      const difference = job.conflict.rowVersion - job.input.rowVersion;
      if (keepLocal) {
        for (const next of state.pending) {
          if (next.kind === "edit" && next.annotationId === job.annotationId) {
            next.input.rowVersion += difference;
            next.key = crypto.randomUUID();
          }
        }
        delete job.conflict;
        delete job.error;
      } else {
        state.pending = state.pending.filter(
          (p) =>
            !(
              (p.kind === "edit" || p.kind === "remove") &&
              p.annotationId === job.annotationId
            ),
        );
      }
      state.revision++;
    });
    announce(changeKey, "synced");
  }
  return { api, sync, status, retry, resolveConflict, changeKey, sessionKey };
}

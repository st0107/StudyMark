// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createOfflineClient } from "./offlineApi";
import { ApiError } from "./errors";
import type { Annotation, StudyDocument, User } from "../types";

const alice: User = {
  id: "alice",
  displayName: "Alice",
  email: "alice@example.test",
  role: "STUDENT",
};
const bob: User = { ...alice, id: "bob" };
const source = new File(["%PDF-1.7 offline"], "lesson.pdf", {
  type: "application/pdf",
});
const upload = {
  file: source,
  pageCount: 2,
  title: "Offline lesson",
  subject: "Math",
};
const time = "2026-12-07T00:00:00Z";
const document: StudyDocument = {
  id: "server-pdf",
  title: upload.title,
  scope: "PERSONAL",
  status: "ACTIVE",
  uploadedBy: alice.id,
  description: "",
  subject: "Math",
  pageCount: 2,
  sizeBytes: source.size,
  contentVersion: 3,
  lastPage: 0,
  annotationCount: 0,
  createdAt: time,
  updatedAt: time,
};
const note: Annotation = {
  id: "server-note",
  documentId: document.id,
  userId: alice.id,
  type: "PAGE_NOTE",
  pageNumber: 2,
  noteText: "Remember this",
  selectedText: null,
  color: null,
  anchor: null,
  rowVersion: 4,
  createdAt: time,
  updatedAt: time,
};
let online = true;
let principal: User | null;
let namespace: string;
let fetchApi: ReturnType<typeof vi.fn<typeof fetch>>;

beforeEach(() => {
  online = true;
  principal = alice;
  namespace = crypto.randomUUID();
  const storage = new Map<string, string>();
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  vi.stubGlobal("navigator", {
    get onLine() {
      return online;
    },
  });
  fetchApi = vi.fn<typeof fetch>(async (url) => {
    if (String(url).endsWith("/auth/me"))
      return principal
        ? Response.json(principal)
        : new Response(null, { status: 401 });
    throw new Error("Unexpected request " + url);
  });
  vi.stubGlobal("fetch", fetchApi);
});
afterEach(() => vi.unstubAllGlobals());

it("replays an interrupted upload with the same key and translates dependent note IDs and versions after restart", async () => {
  const first = createOfflineClient(namespace);
  await first.api.getSession();
  online = false;
  const localPdf = await first.api.uploadDocument(upload);
  const localNote = await first.api.createAnnotation(localPdf.id, {
    type: "PAGE_NOTE",
    pageNumber: 2,
    noteText: note.noteText,
  });
  await first.api.updateAnnotation(localNote.id, {
    rowVersion: localNote.rowVersion,
    noteText: "Edited offline",
  });
  const reopened = createOfflineClient(namespace);
  expect(await reopened.api.getSession()).toEqual(alice);
  expect((await reopened.api.getDocumentContent(localPdf.id)).size).toBe(
    source.size,
  );
  expect((await reopened.api.listAnnotations(localPdf.id))[0].noteText).toBe(
    "Edited offline",
  );

  const uploads: string[] = [];
  const mutations: string[] = [];
  fetchApi.mockImplementation(async (url, options) => {
    const path = String(url).replace("/api/v1", "");
    if (path === "/auth/me") return Response.json(alice);
    expect(new Headers(options?.headers).get("X-StudyMark-Account")).toBe(
      alice.id,
    );
    mutations.push(path);
    if (path === "/documents") {
      uploads.push(new Headers(options?.headers).get("Idempotency-Key")!);
      if (uploads.length === 1)
        throw new TypeError("Response lost after commit");
      return Response.json(document);
    }
    if (path === "/documents/server-pdf/annotations")
      return Response.json(note);
    expect(path).toBe("/annotations/server-note");
    expect(JSON.parse(String(options?.body))).toEqual({
      noteText: "Edited offline",
      rowVersion: 4,
    });
    return Response.json({
      ...note,
      noteText: "Edited offline",
      rowVersion: 5,
    });
  });
  online = true;
  await expect(reopened.sync()).rejects.toMatchObject({
    code: "NETWORK_ERROR",
  });
  expect((await reopened.status(alice.id)).count).toBe(3);
  await Promise.all([reopened.sync(), reopened.sync()]);
  expect(uploads[0]).toBeTruthy();
  expect(uploads[1]).toBe(uploads[0]);
  expect(mutations).toEqual([
    "/documents",
    "/documents",
    "/documents/server-pdf/annotations",
    "/annotations/server-note",
  ]);
  expect((await reopened.status(alice.id)).count).toBe(0);
  online = false;
  expect((await reopened.api.getDocument(localPdf.id)).contentVersion).toBe(3);
  expect((await reopened.api.listAnnotations(localPdf.id))[0]).toMatchObject({
    id: localNote.id,
    rowVersion: 5,
  });
});

it("retains pending work for its owner when the server session changes or expires", async () => {
  const client = createOfflineClient(namespace);
  await client.api.getSession();
  online = false;
  const doc = await client.api.uploadDocument(upload);
  await client.api.createAnnotation(doc.id, {
    type: "PAGE_NOTE",
    pageNumber: 1,
    noteText: "Private",
  });
  principal = bob;
  online = true;
  await expect(client.sync()).rejects.toBeInstanceOf(ApiError);
  expect(
    fetchApi.mock.calls.every(([url]) => String(url).endsWith("/auth/me")),
  ).toBe(true);
  online = false;
  expect(await client.api.listDocuments({ scope: "PERSONAL" })).toEqual([]);
  await expect(client.api.getDocumentContent(doc.id)).rejects.toMatchObject({
    status: 404,
  });
  online = true;
  principal = alice;
  await client.api.getSession();
  expect((await client.status(alice.id)).count).toBe(2);
  principal = null;
  await expect(client.sync()).rejects.toMatchObject({ status: 401 });
  online = false;
  expect(await client.api.getSession()).toBeNull();
});

it("serves previously opened server PDFs offline and evicts revoked content after an authoritative denial", async () => {
  const client = createOfflineClient(namespace);
  await client.api.getSession();
  fetchApi.mockImplementation(async (url) =>
    String(url).endsWith("/content")
      ? new Response(source)
      : Response.json(document),
  );
  await client.api.getDocument(document.id);
  await client.api.getDocumentContent(document.id);
  online = false;
  expect((await client.api.getDocumentContent(document.id)).size).toBe(
    source.size,
  );
  online = true;
  fetchApi.mockResolvedValue(new Response(null, { status: 403 }));
  await expect(
    client.api.getDocumentContent(document.id),
  ).rejects.toMatchObject({ status: 403 });
  online = false;
  await expect(
    client.api.getDocumentContent(document.id),
  ).rejects.toMatchObject({ status: 404 });
});

it("cancels unsent work when its PDF is deleted offline and keeps only the latest unsent page", async () => {
  const client = createOfflineClient(namespace);
  await client.api.getSession();
  online = false;
  const doc = await client.api.uploadDocument(upload);
  await client.api.renameDocument(doc.id, "Changed offline");
  const annotation = await client.api.createAnnotation(doc.id, {
    type: "PAGE_NOTE",
    pageNumber: 1,
    noteText: "Draft note",
  });
  await client.api.deleteAnnotation(annotation.id);
  await client.api.saveProgress(doc.id, 2);
  await client.api.saveProgress(doc.id, 1);
  expect((await client.api.getDocument(doc.id)).title).toBe("Changed offline");
  expect((await client.status(alice.id)).count).toBe(2);
  await client.api.deleteDocument(doc.id);
  online = true;
  expect(await client.sync()).toBe(0);
  expect((await client.status(alice.id)).count).toBe(0);
  expect(fetchApi).toHaveBeenCalledTimes(1);
});

it.each([true, false])(
  "retains a conflicting edit until the student chooses its version (keep local %s)",
  async (keepLocal) => {
    const client = createOfflineClient(namespace);
    await client.api.getSession();
    let latest = { ...note };
    const writes: number[] = [];
    fetchApi.mockImplementation(async (url, options) => {
      const path = String(url);
      if (path.endsWith("/auth/me")) return Response.json(alice);
      if (path.endsWith("/documents/server-pdf"))
        return Response.json(document);
      if (path.endsWith("/documents/server-pdf/annotations"))
        return Response.json([latest]);
      const input = JSON.parse(String(options?.body));
      writes.push(input.rowVersion);
      if (latest.rowVersion !== input.rowVersion)
        return Response.json(
          { code: "VERSION_CONFLICT", message: "This note changed." },
          { status: 409 },
        );
      latest = {
        ...latest,
        noteText: input.noteText,
        rowVersion: latest.rowVersion + 1,
      };
      return Response.json(latest);
    });
    await client.api.listAnnotations(document.id);
    online = false;
    await client.api.updateAnnotation(note.id, {
      rowVersion: note.rowVersion,
      noteText: "My edit",
    });
    latest = { ...latest, rowVersion: 5, noteText: "Other edit" };
    online = true;
    await client.sync();
    const pending = await client.status(alice.id);
    expect(pending.conflict).toMatchObject({
      server: "Other edit",
      local: "My edit",
    });
    expect(await client.sync()).toBe(0);
    await client.resolveConflict(pending.conflict!.key, keepLocal);
    await client.sync();
    expect(writes).toEqual(keepLocal ? [4, 5] : [4]);
    online = false;
    expect((await client.api.listAnnotations(document.id))[0].noteText).toBe(
      keepLocal ? "My edit" : "Other edit",
    );
    expect((await client.status(alice.id)).count).toBe(0);
  },
);

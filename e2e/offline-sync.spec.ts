import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import type {
  Annotation,
  CreateAnnotationInput,
  StudyDocument,
  User,
} from "../src/shared/types";

test.use({ baseURL: "http://127.0.0.1:4175" });

test("offline PDF, page note and highlight survive reload and sync to their server document on reconnect", async ({
  page,
  context,
}) => {
  const user: User = {
    id: "student",
    displayName: "Student",
    email: "student@example.test",
    role: "STUDENT",
  };
  const serverId = "server-assigned-pdf";
  const title = "Offline collections";
  const bytes = await readFile("public/samples/java-collections.pdf");
  let document: StudyDocument | undefined;
  const notes: Annotation[] = [];
  const writes: string[] = [];
  const keys = new Set<string>();
  await context.route("**/api/v1/**", async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.slice("/api/v1".length);
    if (path === "/auth/me") return route.fulfill({ json: user });
    expect(req.headers()["x-studymark-account"]).toBe(user.id);
    if (req.method() !== "GET") {
      const key = req.headers()["idempotency-key"];
      expect(key).toBeTruthy();
      expect(keys.has(key)).toBe(false);
      keys.add(key);
      writes.push(path);
    }
    if (path === "/documents" && req.method() === "POST") {
      expect(req.postDataBuffer()?.includes(bytes)).toBe(true);
      expect(req.postDataBuffer()?.includes(Buffer.from(title))).toBe(true);
      const time = new Date().toISOString();
      document = {
        id: serverId,
        uploadedBy: user.id,
        scope: "PERSONAL",
        title,
        subject: "General",
        status: "ACTIVE",
        description: "",
        pageCount: 20,
        sizeBytes: bytes.length,
        contentVersion: 7,
        createdAt: time,
        updatedAt: time,
        lastPage: 0,
        annotationCount: 0,
      };
      return route.fulfill({ json: document });
    }
    if (path === "/documents")
      return route.fulfill({ json: document ? [document] : [] });
    if (path === "/annotations")
      return route.fulfill({
        json: notes.map((note) => ({ ...note, document })),
      });
    if (!document) return route.fulfill({ status: 404, json: {} });
    if (path === "/documents/" + serverId)
      return route.fulfill({ json: document });
    if (path === "/documents/" + serverId + "/content")
      return route.fulfill({ contentType: "application/pdf", body: bytes });
    if (path === "/documents/" + serverId + "/progress") {
      document.lastPage = req.postDataJSON().lastPage;
      return route.fulfill({ status: 204 });
    }
    if (path === "/documents/" + serverId + "/annotations") {
      if (req.method() === "GET") return route.fulfill({ json: notes });
      const input: CreateAnnotationInput = req.postDataJSON();
      const time = new Date().toISOString();
      const note = {
        ...input,
        documentId: serverId,
        id: "note-" + notes.length,
        userId: user.id,
        noteText: input.noteText ?? "",
        color: input.color ?? null,
        selectedText: input.selectedText ?? null,
        anchor: input.anchor ?? null,
        rowVersion: 1,
        createdAt: time,
        updatedAt: time,
      };
      notes.push(note);
      document.annotationCount++;
      return route.fulfill({ json: note });
    }
    return route.fulfill({ status: 404, json: {} });
  });

  await page.goto("/my-pdfs");
  await expect(
    page.getByRole("heading", { name: "My PDFs", exact: true }),
  ).toBeVisible();
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await expect
    .poll(() =>
      page.evaluate(() => Boolean(navigator.serviceWorker.controller)),
    )
    .toBe(true);
  await context.setOffline(true);
  await page
    .getByRole("button", { name: "Upload PDF", exact: true })
    .first()
    .click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByLabel("Choose PDF file")
    .setInputFiles("public/samples/java-collections.pdf");
  await dialog.getByLabel("Document title").fill(title);
  await dialog.getByRole("button", { name: "Upload PDF", exact: true }).click();
  await page.getByRole("link", { name: title, exact: true }).click();
  await page.getByRole("button", { name: "Add note", exact: true }).click();
  await page.getByLabel("Your note").fill("Created without a connection.");
  await page.getByRole("button", { name: "Save note", exact: true }).click();
  await expect(
    page.getByText("Created without a connection.", { exact: true }),
  ).toBeVisible();
  const sheet = page.locator('.pdf-page[data-page-number="1"]');
  await expect(sheet).toHaveAttribute("data-rendered", "true");
  await sheet.locator(".textLayer").evaluate((layer) => {
    const span = [...layer.querySelectorAll("span")].find(
      (s) => (s.textContent?.length ?? 0) > 30,
    )!;
    const range = window.document.createRange();
    range.selectNodeContents(span);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    layer.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
  });
  await expect(
    page.getByRole("button", { name: "Search Google" }),
  ).toBeDisabled();
  await page
    .getByRole("button", { name: "Highlight blue", exact: true })
    .click();
  await expect(sheet.locator(".pdf-highlight").first()).toBeVisible();
  await page.reload();
  await expect(sheet.locator(".pdf-highlight").first()).toBeVisible();
  await expect(
    page.getByText("Created without a connection.", { exact: true }),
  ).toBeVisible();
  expect(writes).toEqual([]);

  await context.setOffline(false);
  await expect.poll(() => notes.length).toBe(2);
  expect(writes[0]).toBe("/documents");
  expect(notes).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        type: "PAGE_NOTE",
        noteText: "Created without a connection.",
      }),
      expect.objectContaining({
        type: "HIGHLIGHT",
        anchor: expect.objectContaining({ documentContentVersion: 7 }),
      }),
    ]),
  );
  await expect(page.locator(".offline-sync-status")).toHaveCount(0);
  await page.reload();
  await expect(sheet.locator(".pdf-highlight").first()).toBeVisible();
  await expect(
    page.getByText("Created without a connection.", { exact: true }),
  ).toBeVisible();
  const readerUrl = page.url();

  await context.setOffline(true);
  await page.getByRole("button", { name: "Add note", exact: true }).click();
  await page.getByLabel("Your note").fill("Saved before closing the app.");
  await page.getByRole("button", { name: "Save note", exact: true }).click();
  await expect(
    page.getByText("Saved before closing the app.", { exact: true }),
  ).toBeVisible();
  await page.close();
  expect(notes).toHaveLength(2);

  await context.setOffline(false);
  const reopened = await context.newPage();
  await reopened.goto("/reader/unavailable-document");
  await expect(
    reopened.getByRole("heading", { name: "This document is unavailable" }),
  ).toBeVisible();
  await expect
    .poll(() => notes.map((item) => item.noteText))
    .toContain("Saved before closing the app.");
  await reopened.goto(readerUrl);
  await expect(
    reopened.getByText("Saved before closing the app.", { exact: true }),
  ).toBeVisible();
});

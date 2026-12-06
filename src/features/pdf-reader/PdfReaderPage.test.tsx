import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { api } from "../../shared/api";
import type { StudyDocument } from "../../shared/types";
import PdfReaderPage from "./PdfReaderPage";

vi.mock("../auth/AuthProvider", () => ({
  useAuth: () => ({ user: { id: "reader" } }),
}));
vi.mock("./PdfViewport", () => ({
  PdfViewport: ({ pageNumber }: { pageNumber: number }) => (
    <div>Rendered page {pageNumber}</div>
  ),
}));
vi.mock("../../shared/api", async () => ({
  ...(await import("../../shared/api/errors")),
  isMockApi: true,
  api: {
    getDocument: vi.fn(),
    getDocumentContent: vi.fn(),
    listAnnotations: vi.fn(),
    saveProgress: vi.fn(),
  },
}));

function renderReader() {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  });
  const document: StudyDocument = {
    id: "material",
    title: "Study material",
    description: "",
    subject: "Computing",
    scope: "SHARED",
    status: "PUBLISHED",
    uploadedBy: "admin",
    pageCount: 20,
    sizeBytes: 100,
    contentVersion: 1,
    createdAt: "2026-01-01",
    updatedAt: "2026-01-01",
    lastPage: 3,
    annotationCount: 0,
  };
  client.setQueryData(["document", "reader", "material"], document);
  client.setQueryData(["document-content", "reader", "material"], new Blob());
  client.setQueryData(["annotations", "reader", "material"], []);
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/reader/material"]}>
        <Routes>
          <Route path="/reader/:documentId" element={<PdfReaderPage />} />
          <Route
            path="/library"
            element={<Link to="/reader/material">Open material</Link>}
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return client;
}

describe("reading progress", () => {
  it("resumes the latest committed page when reopening a cached document", async () => {
    let finishSave!: () => void;
    vi.mocked(api.saveProgress).mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finishSave = resolve;
        }),
    );
    const client = renderReader();

    expect(screen.getByText("Rendered page 3")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    await waitFor(() =>
      expect(api.saveProgress).toHaveBeenCalledWith("material", 4),
    );
    // Navigation may finish before an asynchronous progress write commits.
    fireEvent.click(screen.getByRole("link", { name: "Back to library" }));
    finishSave();
    await waitFor(() =>
      expect(
        client.getQueryData<StudyDocument>(["document", "reader", "material"])
          ?.lastPage,
      ).toBe(4),
    );
    fireEvent.click(screen.getByRole("link", { name: "Open material" }));
    expect(screen.getByText("Rendered page 4")).toBeInTheDocument();
    expect(api.getDocument).not.toHaveBeenCalled();
    client.clear();
  });

  it("coalesces rapid page changes behind a delayed write and resumes a backward jump", async () => {
    let finishFirst!: () => void;
    const committed: number[] = [];
    vi.mocked(api.saveProgress).mockImplementation(async (_id, page) => {
      if (!committed.length) {
        await new Promise<void>((resolve) => {
          finishFirst = resolve;
        });
      }
      committed.push(page);
    });
    const client = renderReader();
    const next = screen.getByRole("button", { name: "Next page" });
    fireEvent.click(next);
    await waitFor(() =>
      expect(api.saveProgress).toHaveBeenCalledWith("material", 4),
    );
    fireEvent.click(next);
    fireEvent.click(next);
    fireEvent.click(screen.getByRole("button", { name: "Previous page" }));
    fireEvent.click(screen.getByRole("link", { name: "Back to library" }));
    fireEvent.click(screen.getByRole("link", { name: "Open material" }));
    expect(screen.getByText("Rendered page 5")).toBeInTheDocument();
    expect(api.saveProgress).toHaveBeenCalledTimes(1);
    finishFirst();
    await waitFor(() => expect(committed).toEqual([4, 5]));
    const documentKey = ["document", "reader", "material"];
    expect(client.getQueryData<StudyDocument>(documentKey)?.lastPage).toBe(5);

    fireEvent.click(screen.getByRole("button", { name: "Previous page" }));
    fireEvent.click(screen.getByRole("button", { name: "Previous page" }));
    fireEvent.click(screen.getByRole("link", { name: "Back to library" }));
    await waitFor(() => expect(committed.at(-1)).toBe(3));
    fireEvent.click(screen.getByRole("link", { name: "Open material" }));
    expect(screen.getByText("Rendered page 3")).toBeInTheDocument();
    client.clear();
  });

  it("does not send a queued page after the account cache has been cleared", async () => {
    let finishFirst!: () => void;
    vi.mocked(api.saveProgress).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishFirst = resolve;
        }),
    );
    const client = renderReader();
    const next = screen.getByRole("button", { name: "Next page" });
    fireEvent.click(next);
    await waitFor(() =>
      expect(api.saveProgress).toHaveBeenCalledWith("material", 4),
    );
    fireEvent.click(next);
    fireEvent.click(screen.getByRole("link", { name: "Back to library" }));
    client.clear();
    finishFirst();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(api.saveProgress).toHaveBeenCalledTimes(1);
    expect(client.getQueryData(["document", "reader", "material"])).toBeUndefined();
  });

  it("retries a failed page save without changing the displayed page", async () => {
    vi.mocked(api.saveProgress)
      .mockRejectedValueOnce(new Error("Could not save progress"))
      .mockResolvedValue(undefined);
    const client = renderReader();
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    await screen.findByRole("alert");
    expect(screen.getByText("Rendered page 4")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() =>
      expect(screen.queryByRole("alert")).not.toBeInTheDocument(),
    );
    expect(vi.mocked(api.saveProgress).mock.calls).toEqual([
      ["material", 4],
      ["material", 4],
    ]);
    client.clear();
  });

  it("resumes and retries the last requested page when its save failed after leaving", async () => {
    let rejectSave!: (error: Error) => void;
    vi.mocked(api.saveProgress)
      .mockImplementationOnce(
        () => new Promise<void>((_, reject) => { rejectSave = reject; }),
      )
      .mockResolvedValue(undefined);
    const client = renderReader();
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    await waitFor(() =>
      expect(api.saveProgress).toHaveBeenCalledWith("material", 4),
    );
    fireEvent.click(screen.getByRole("link", { name: "Back to library" }));
    rejectSave(new Error("Connection interrupted"));
    await new Promise((resolve) => setTimeout(resolve, 0));

    fireEvent.click(screen.getByRole("link", { name: "Open material" }));
    expect(screen.getByText("Rendered page 4")).toBeInTheDocument();
    await waitFor(() => expect(api.saveProgress).toHaveBeenCalledTimes(2));
    const documentKey = ["document", "reader", "material"];
    expect(client.getQueryData<StudyDocument>(documentKey)?.lastPage).toBe(4);
    client.clear();
  });

  it("saves a backward jump even if the preceding write committed without a response", async () => {
    let storedPage = 3;
    vi.mocked(api.saveProgress)
      .mockImplementationOnce(async (_id, page) => {
        storedPage = page;
        throw new Error("Connection interrupted");
      })
      .mockImplementation(async (_id, page) => {
        storedPage = page;
      });
    const client = renderReader();
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    await screen.findByRole("alert");
    expect(storedPage).toBe(4);
    fireEvent.click(screen.getByRole("button", { name: "Previous page" }));
    await waitFor(() => expect(storedPage).toBe(3));
    client.clear();
  });

  it("preserves the committed position when an older document refresh arrives late", async () => {
    vi.mocked(api.saveProgress).mockResolvedValue(undefined);
    const client = renderReader();
    const key = ["document", "reader", "material"];
    const before = client.getQueryData<StudyDocument>(key)!;
    let finishRefresh!: (doc: StudyDocument) => void;
    vi.mocked(api.getDocument).mockImplementationOnce(
      () => new Promise<StudyDocument>((resolve) => {
        finishRefresh = resolve;
      }),
    );
    const refreshing = client.refetchQueries({ queryKey: key });
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    await waitFor(() =>
      expect(client.getQueryData<StudyDocument>(key)?.lastPage).toBe(4),
    );
    finishRefresh({ ...before, title: "Updated material" });
    await refreshing;
    fireEvent.click(screen.getByRole("link", { name: "Back to library" }));
    fireEvent.click(screen.getByRole("link", { name: "Open material" }));
    expect(screen.getByText("Rendered page 4")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Updated material" })).toBeVisible();
    client.clear();
  });
});

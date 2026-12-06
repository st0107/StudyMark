import { act, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { PdfPageView } from "./PdfPageView";

vi.mock("../pdfEngine", () => ({
  pdfjs: {
    TextLayer: class {
      async render() {}
      cancel() {}
    },
  },
}));

describe("PDF rendering cancellation", () => {
  it("handles a cancelled canvas immediately while its text request is pending", async () => {
    let rejectCanvas: (reason: Error) => void = () => {};
    let resolveText: (content: { items: { str: string }[] }) => void = () => {};
    const firstCanvas = new Promise<void>((_resolve, reject) => {
      rejectCanvas = reject;
    });
    const firstText = new Promise<{ items: { str: string }[] }>((resolve) => {
      resolveText = resolve;
    });
    const cancel = vi.fn(() =>
      rejectCanvas(
        Object.assign(new Error("Cancelled"), {
          name: "RenderingCancelledException",
        }),
      ),
    );
    const getPage = vi.fn().mockImplementation(async (page: number) => ({
      getViewport: ({ scale }: { scale: number }) => ({
        width: 600 * scale,
        height: 800 * scale,
      }),
      render: () => ({
        promise: page === 1 ? firstCanvas : Promise.resolve(),
        cancel: page === 1 ? cancel : vi.fn(),
      }),
      getTextContent: () =>
        page === 1
          ? firstText
          : Promise.resolve({ items: [{ str: "Second page" }] }),
    }));
    const pdf = { numPages: 2, getPage } as unknown as PDFDocumentProxy;
    const props = {
      pdf,
      pageNumber: 1,
      width: 600,
      zoom: 1,
      contentVersion: 1,
      annotations: [],
      onSize: vi.fn(),
      onReady: vi.fn(),
      onSelection: vi.fn(),
      onOpenNotes: vi.fn(),
    };
    const { rerender } = render(<PdfPageView {...props} />);
    await waitFor(() => expect(getPage).toHaveBeenCalledWith(1));
    rerender(<PdfPageView {...props} pageNumber={2} />);
    await waitFor(() =>
      expect(screen.queryByRole("status")).not.toBeInTheDocument(),
    );
    expect(cancel).toHaveBeenCalled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByLabelText("PDF page 2")).toBeInTheDocument();
    expect(props.onSize).toHaveBeenCalledWith(2, { width: 600, height: 800 });
    expect(props.onReady).toHaveBeenCalledWith(2);
    // Settle the abandoned text request after the second page has rendered.
    await act(async () => {
      resolveText({ items: [{ str: "First page" }] });
    });
    expect(screen.getByLabelText("PDF page 2")).toBeInTheDocument();
    expect(props.onReady).not.toHaveBeenCalledWith(1);
  });
});

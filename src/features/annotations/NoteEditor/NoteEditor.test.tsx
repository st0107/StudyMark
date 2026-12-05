import { describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NoteEditor } from "./index";
import type { HighlightColor } from "../../../shared/types";
import {
  discardDocumentDrafts,
  loadAnnotations,
  openNoteDraft,
  useDraftUnloadGuard,
  useNoteDrafts,
} from "../noteDrafts";

function Editor({ userId, onSave, selectedText }: {
  userId: string;
  onSave: (text: string, color: HighlightColor) => Promise<void>;
  selectedText?: string;
}) {
  const [draft] = useNoteDrafts(userId);
  return draft ? (
    <NoteEditor
      draft={draft}
      onSave={onSave}
      selectedText={selectedText}
      requireText={!selectedText}
    />
  ) : null;
}

function startDraft(userId: string, text = "", color: HighlightColor = "#FFE066") {
  openNoteDraft({ userId, documentId: "book", pageNumber: 2 }, text, color);
}

function UnloadGuard({ userId }: { userId?: string }) {
  useDraftUnloadGuard(userId);
  return null;
}

function unloadAllowed() {
  return window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
}

describe("private note editing", () => {
  it("rejects an empty page note without sending a mutation", async () => {
    const save = vi.fn();
    startDraft("empty");
    render(<Editor userId="empty" onSave={save} />);
    await userEvent.click(screen.getByRole("button", { name: "Save note" }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Write a note before saving",
    );
    expect(save).not.toHaveBeenCalled();
  });

  it("keeps the draft after a rejected save and retries the same content", async () => {
    const save = vi
      .fn()
      .mockRejectedValueOnce(new Error("Storage unavailable"))
      .mockResolvedValueOnce(undefined);
    startDraft("retry");
    render(<Editor userId="retry" onSave={save} />);
    await userEvent.type(
      screen.getByRole("textbox", { name: "Your note" }),
      "Review the key idea.",
    );
    await userEvent.click(screen.getByRole("button", { name: "Save note" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Your draft is kept",
    );
    expect(screen.getByRole("textbox")).toHaveValue("Review the key idea.");
    await userEvent.click(screen.getByRole("button", { name: "Retry save" }));
    expect(save).toHaveBeenNthCalledWith(2, "Review the key idea.", "#FFE066");
  });

  it("can remove a highlight note while retaining its color and anchor", async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    startDraft("remove", "Remove me", "#A8D8FF");
    render(
      <Editor
        userId="remove"
        selectedText="A selected passage"
        onSave={save}
      />,
    );
    await userEvent.clear(screen.getByRole("textbox"));
    await userEvent.click(screen.getByRole("button", { name: "Save note" }));
    expect(save).toHaveBeenCalledWith("", "#A8D8FF");
  });

  it("recovers after remount only for its owner and guards reload until discarded", async () => {
    const save = vi.fn();
    startDraft("alex");
    const guard = render(<UnloadGuard userId="alex" />);
    const view = render(<Editor userId="alex" onSave={save} />);
    expect(unloadAllowed()).toBe(true);
    await userEvent.type(screen.getByRole("textbox"), "Unfinished thought");
    view.unmount();
    expect(unloadAllowed()).toBe(false);
    guard.rerender(<UnloadGuard />);
    expect(unloadAllowed()).toBe(true);
    guard.rerender(<UnloadGuard userId="sam" />);
    const next = render(<Editor userId="sam" onSave={save} />);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(unloadAllowed()).toBe(true);
    guard.rerender(<UnloadGuard userId="alex" />);
    expect(unloadAllowed()).toBe(false);
    next.rerender(<Editor userId="alex" onSave={save} />);
    expect(screen.getByRole("textbox")).toHaveValue("Unfinished thought");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(unloadAllowed()).toBe(true);
  });

  it("releases deleted drafts after confirmation and keeps them through a failed fetch", async () => {
    const userId = "deleted";
    const target = { userId, documentId: "book", pageNumber: 2 };
    openNoteDraft({ ...target, annotationId: "annotation" }, "Old text");
    render(<><UnloadGuard userId={userId} /><Editor userId={userId} onSave={vi.fn()} /></>);
    await userEvent.type(screen.getByRole("textbox"), " has edits");
    await expect(loadAnnotations(userId, async () => { throw new Error("offline"); }, "book"))
      .rejects.toThrow("offline");
    expect(unloadAllowed()).toBe(false);
    await act(async () => { await loadAnnotations(userId, async () => [], "book"); });
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(unloadAllowed()).toBe(true);
    act(() => openNoteDraft(target));
    await userEvent.type(screen.getByRole("textbox"), "New page note");
    expect(unloadAllowed()).toBe(false);
    act(() => discardDocumentDrafts(userId, "book"));
    expect(unloadAllowed()).toBe(true);
  });
});

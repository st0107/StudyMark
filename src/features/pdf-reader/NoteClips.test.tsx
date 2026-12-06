import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { Annotation } from "../../shared/types";
import { NoteClips } from "./NoteClips";

function passage(id: string, y: number): Annotation {
  return {
    id,
    userId: "student",
    documentId: "book",
    type: "HIGHLIGHT",
    pageNumber: 2,
    selectedText: id,
    anchor: {
      schemaVersion: 1,
      documentContentVersion: 1,
      pageNumber: 2,
      rects: [{ x: 0.2, y, width: 0.5, height: 0.02 }],
    },
    color: "#FFE066",
    noteText: `Remember ${id}`,
    rowVersion: 1,
    createdAt: "2026-01-01",
    updatedAt: "2026-01-01",
  };
}

it("groups nearby passage notes in reading order and separates them when zoom creates room", () => {
  const first = passage("interfaces", 0.20);
  const second = passage("implementations", 0.26);
  const third = passage("examples", 0.75);
  const props = {
    annotations: [third, second, first],
    onOpenNotes: vi.fn(),
    pageNumber: 2,
  };
  const view = render(<NoteClips {...props} pageHeight={500} />);
  const group = screen.getByRole("button", { name: "Open 2 notes on page 2" });
  fireEvent.focus(group);
  const preview = within(screen.getByRole("tooltip"));
  expect(preview.getByText(first.noteText)).toBeInTheDocument();
  expect(preview.getByText(second.noteText)).toBeInTheDocument();
  expect(preview.queryByText(third.noteText)).toBeNull();
  fireEvent.click(group);
  expect(props.onOpenNotes).toHaveBeenCalledWith([first, second], group);
  view.rerender(<NoteClips {...props} pageHeight={1000} />);
  expect(screen.getAllByRole("button", { name: "Open note on page 2" })).toHaveLength(3);
});

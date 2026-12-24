import { describe, expect, it } from "vite-plus/test";
import type { AssistantThreadBookmark } from "@t3tools/contracts/assistantCitations";

import { findOverlappingBookmark, orderThreadMarks } from "./threadBookmarks.logic";

function bookmark(
  id: string,
  input: { messageId: string; start: number; end: number },
): AssistantThreadBookmark {
  return {
    id,
    citation: {
      version: 1,
      environmentId: "env-1",
      threadId: "thread-1",
      messageId: input.messageId,
      text: "quoted text",
      start: input.start,
      end: input.end,
      prefix: "",
      suffix: "",
    },
    createdAt: "2026-01-01T00:00:00.000Z",
  } as AssistantThreadBookmark;
}

describe("findOverlappingBookmark", () => {
  const bookmarks = [
    bookmark("a", { messageId: "message-1", start: 10, end: 20 }),
    bookmark("b", { messageId: "message-2", start: 0, end: 5 }),
  ];

  it("finds a bookmark whose range exactly matches", () => {
    const found = findOverlappingBookmark(bookmarks, {
      messageId: "message-1",
      start: 10,
      end: 20,
    });
    expect(found?.id).toBe("a");
  });

  it("finds a bookmark whose range partially overlaps", () => {
    const found = findOverlappingBookmark(bookmarks, {
      messageId: "message-1",
      start: 15,
      end: 25,
    });
    expect(found?.id).toBe("a");
  });

  it("finds a bookmark that fully contains the selection", () => {
    const found = findOverlappingBookmark(bookmarks, {
      messageId: "message-1",
      start: 12,
      end: 18,
    });
    expect(found?.id).toBe("a");
  });

  it("does not match a different message even with the same offsets", () => {
    const found = findOverlappingBookmark(bookmarks, {
      messageId: "message-3",
      start: 10,
      end: 20,
    });
    expect(found).toBeNull();
  });

  it("does not match an adjacent, non-overlapping range", () => {
    const found = findOverlappingBookmark(bookmarks, {
      messageId: "message-1",
      start: 20,
      end: 30,
    });
    expect(found).toBeNull();
  });

  it("returns null when there is no overlap", () => {
    const found = findOverlappingBookmark(bookmarks, {
      messageId: "message-1",
      start: 100,
      end: 110,
    });
    expect(found).toBeNull();
  });
});

describe("orderThreadMarks", () => {
  const messages = [
    { id: "u1", role: "user", text: "first question" },
    { id: "a1", role: "assistant", text: "first answer" },
    { id: "u2", role: "user", text: "second question" },
    { id: "a2", role: "assistant", text: "second answer" },
  ];

  it("orders by message, then by position within the message", () => {
    const result = orderThreadMarks(
      [
        bookmark("late", { messageId: "a2", start: 0, end: 3 }),
        bookmark("b", { messageId: "a1", start: 20, end: 30 }),
        bookmark("a", { messageId: "a1", start: 5, end: 9 }),
      ],
      messages,
    );
    expect(result.map((mark) => mark.bookmark.id)).toEqual(["a", "b", "late"]);
  });

  it("resolves the last user message before each mark", () => {
    const result = orderThreadMarks(
      [
        bookmark("x", { messageId: "a1", start: 0, end: 1 }),
        bookmark("y", { messageId: "a2", start: 0, end: 1 }),
      ],
      messages,
    );
    expect(result.map((mark) => mark.prompt)).toEqual(["first question", "second question"]);
  });

  it("has no prompt when no user message precedes the mark", () => {
    const result = orderThreadMarks(
      [bookmark("x", { messageId: "a1", start: 0, end: 1 })],
      [{ id: "a1", role: "assistant", text: "hi" }],
    );
    expect(result[0]?.prompt).toBeNull();
  });

  it("puts marks on unloaded history first, oldest first", () => {
    const older = { ...bookmark("old", { messageId: "gone", start: 0, end: 1 }) };
    const newer = {
      ...bookmark("new", { messageId: "gone-2", start: 0, end: 1 }),
      createdAt: "2026-02-01T00:00:00.000Z",
    } as AssistantThreadBookmark;
    const result = orderThreadMarks(
      [bookmark("loaded", { messageId: "a1", start: 0, end: 1 }), newer, older],
      messages,
    );
    expect(result.map((mark) => mark.bookmark.id)).toEqual(["old", "new", "loaded"]);
    expect(result[0]?.prompt).toBeNull();
    expect(result[1]?.prompt).toBeNull();
  });
});

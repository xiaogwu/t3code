import { describe, expect, it } from "vite-plus/test";
import { EnvironmentId, MessageId, ThreadBookmarkId, ThreadId } from "@t3tools/contracts";
import type { AssistantThreadBookmark } from "@t3tools/contracts";
import { serializeAssistantCitation } from "@t3tools/shared/assistantCitations";
import {
  ATTACHMENT_ONLY_BOOTSTRAP_PROMPT,
  formatComposerContextReference,
  toComposerContextId,
} from "@t3tools/shared/composerContextReferences";
import type { MessagesTimelineRow } from "./MessagesTimeline.logic";
import { deriveTimelineMinimapItems, resolveTimelineMinimapPreview } from "./timelineMinimapItems";

function messageRow(id: string, role: "user" | "assistant", text: string): MessagesTimelineRow {
  return {
    kind: "message",
    id: `row:${id}`,
    createdAt: "2026-04-01T00:00:00.000Z",
    message: {
      id: MessageId.make(id),
      role,
      text,
      runId: null,
      streaming: false,
      createdAt: "2026-04-01T00:00:00.000Z",
      updatedAt: "2026-04-01T00:00:00.000Z",
    },
    durationStart: "2026-04-01T00:00:00.000Z",
    showAssistantMeta: true,
    showAssistantCopyButton: false,
    assistantCopyStreaming: false,
  } as MessagesTimelineRow;
}

function bookmark(id: string, messageId: string, start: number): AssistantThreadBookmark {
  return {
    id: ThreadBookmarkId.make(id),
    citation: {
      version: 1,
      environmentId: EnvironmentId.make("env-1"),
      threadId: ThreadId.make("thread-1"),
      messageId: MessageId.make(messageId),
      text: `quote-${id}`,
      start,
      end: start + 5,
      prefix: "before ",
      suffix: " after",
    },
    createdAt: "2026-04-01T00:00:00.000Z",
  };
}

function indexBookmarks(bookmarks: ReadonlyArray<AssistantThreadBookmark>) {
  const map = new Map<MessageId, Array<AssistantThreadBookmark>>();
  for (const entry of bookmarks) {
    const forMessage = map.get(entry.citation.messageId) ?? [];
    forMessage.push(entry);
    map.set(entry.citation.messageId, forMessage);
  }
  return map;
}

const bookmarkRows: ReadonlyArray<MessagesTimelineRow> = [
  messageRow("user-1", "user", "first prompt"),
  messageRow("assistant-1", "assistant", "first answer"),
  messageRow("assistant-2", "assistant", "second answer"),
  messageRow("user-2", "user", "second prompt"),
  messageRow("assistant-3", "assistant", "third answer"),
];

describe("deriveTimelineMinimapItems", () => {
  it("emits only prompts when there are no bookmarks", () => {
    const items = deriveTimelineMinimapItems(bookmarkRows, new Map());

    expect(items.map((item) => item.kind)).toEqual(["prompt", "prompt"]);
    expect(items.map((item) => item.rowIndex)).toEqual([0, 3]);
  });

  it("anchors a bookmark between the prompts that bracket it", () => {
    const items = deriveTimelineMinimapItems(
      bookmarkRows,
      indexBookmarks([bookmark("b1", "assistant-1", 10)]),
    );

    expect(items.map((item) => item.kind)).toEqual(["prompt", "bookmark", "prompt"]);
    // Sits after its own turn's prompt and before the next one.
    expect(items[1]?.rowIndex).toBe(1);
  });

  it("orders several bookmarks in one message by anchor offset", () => {
    const items = deriveTimelineMinimapItems(
      bookmarkRows,
      // Deliberately supplied out of order.
      indexBookmarks([bookmark("late", "assistant-1", 80), bookmark("early", "assistant-1", 10)]),
    );

    const bookmarkIds = items.flatMap((item) =>
      item.kind === "bookmark" ? [item.bookmark.id] : [],
    );
    expect(bookmarkIds).toEqual(["early", "late"]);
  });

  it("orders bookmarks across messages by position in the turn", () => {
    const items = deriveTimelineMinimapItems(
      bookmarkRows,
      indexBookmarks([
        bookmark("second-msg", "assistant-2", 5),
        bookmark("first-msg", "assistant-1", 90),
      ]),
    );

    const bookmarkIds = items.flatMap((item) =>
      item.kind === "bookmark" ? [item.bookmark.id] : [],
    );
    expect(bookmarkIds).toEqual(["first-msg", "second-msg"]);
  });

  it("labels a bookmark with the prompt whose turn it belongs to", () => {
    const items = deriveTimelineMinimapItems(
      bookmarkRows,
      indexBookmarks([bookmark("b1", "assistant-3", 10)]),
    );

    const entry = items.find((item) => item.kind === "bookmark");
    expect(entry?.userText).toBe("second prompt");
  });

  it.each(["", "Ultrathink:\n"])(
    "omits bootstrap text from the minimap label and tooltip (%j)",
    (prefix) => {
      const at = "2026-10-01T00:00:00Z";
      const items = deriveTimelineMinimapItems([
        {
          kind: "message",
          id: "image-only",
          createdAt: at,
          showAssistantMeta: false,
          showAssistantCopyButton: false,
          assistantCopyStreaming: false,
          message: {
            id: MessageId.make("image-only"),
            role: "user",
            text: prefix + ATTACHMENT_ONLY_BOOTSTRAP_PROMPT,
            runId: null,
            streaming: false,
            createdAt: at,
            updatedAt: at,
          },
        },
      ]);
      expect(items).toEqual([
        { kind: "prompt", id: "image-only", rowIndex: 0, userText: "", assistantText: null },
      ]);
      expect(resolveTimelineMinimapPreview(items[0]!)?.userText).toBeNull();
    },
  );
});

describe("resolveTimelineMinimapPreview", () => {
  it("previews a thread autolink as prose, not its URL", () => {
    const preview = resolveTimelineMinimapPreview({
      kind: "prompt",
      id: "turn-1",
      rowIndex: 0,
      userText: null,
      assistantText:
        "Started <t3-thread://v2/env-1/thread-1> and [Fix CI](t3-thread://v2/env-1/t2).",
    });
    expect(preview?.kind === "prompt" ? preview.assistantText : null).toBe(
      "Started a thread and Fix CI.",
    );
  });

  it("previews a quote, a context chip and a file link in the user's message as their text", () => {
    const quote = serializeAssistantCitation({
      version: 1,
      environmentId: EnvironmentId.make("env-1"),
      threadId: ThreadId.make("thread-1"),
      messageId: MessageId.make("assistant-1"),
      text: "The cache misses on a cold start.",
      start: 0,
      end: 33,
      prefix: "",
      suffix: "",
    });
    const file = formatComposerContextReference({
      kind: "file",
      contextId: toComposerContextId("readme"),
      label: "README.md",
    });
    const preview = resolveTimelineMinimapPreview({
      kind: "prompt",
      id: "turn-1",
      rowIndex: 0,
      userText: `${quote}\nWhere do ${file} and [math.ts](src/math.ts) cover this?`,
      assistantText: null,
    });
    expect(preview?.userText).toBe(
      "The cache misses on a cold start. Where do README.md and math.ts cover this?",
    );
  });

  it("runs a tight list item's inline text together, as in a paragraph", () => {
    const preview = resolveTimelineMinimapPreview({
      kind: "prompt",
      id: "turn-1",
      rowIndex: 0,
      userText: null,
      assistantText:
        "Done:\n\n- **Cache**: warm on start.\n- Run `vp test`, then [ship](https://example.com/ship).",
    });
    expect(preview?.kind === "prompt" ? preview.assistantText : null).toBe("Done: Cache: warm on start. Run vp test, then ship.");
    const nested = resolveTimelineMinimapPreview({
      kind: "prompt",
      id: "turn-1",
      rowIndex: 0,
      userText: null,
      assistantText: "- **One**\n  - two\n\n  three\n- ```\n  four\n  ```",
    });
    expect(nested?.kind === "prompt" ? nested.assistantText : null).toBe("One two three four");
  });

  it("leaves footnote markers and the footnote list out of the preview", () => {
    const preview = resolveTimelineMinimapPreview({
      kind: "prompt",
      id: "turn-1",
      rowIndex: 0,
      userText: null,
      assistantText: "Checked the cache first[^1] and it was stale.\n\n[^1]: Redis TTL is 60s.",
    });
    expect(preview?.kind === "prompt" ? preview.assistantText : null).toBe("Checked the cache first and it was stale.");
  });

  it("does not split a surrogate pair at the preview slice boundary", () => {
    const linkStart = "[Build log](https://example.com/builds/1042/log?sig=";
    const linkEnd = ") ";
    const pad = "a".repeat(1_499 - linkStart.length - linkEnd.length);
    const preview = resolveTimelineMinimapPreview({
      kind: "prompt",
      id: "turn-1",
      rowIndex: 0,
      userText: `${linkStart}${pad}${linkEnd}🎉 the release build passed`,
      assistantText: null,
    });
    expect(preview?.userText).toBe("Build log");
  });
});

import { describe, expect, it } from "vite-plus/test";
import type { AssistantThreadBookmark } from "@t3tools/contracts/assistantCitations";
import {
  EnvironmentId,
  MessageId,
  ThreadBookmarkId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { serializeAssistantCitation } from "@t3tools/shared/assistantCitations";
import {
  formatComposerContextReference,
  toComposerContextId,
} from "@t3tools/shared/composerContextReferences";
import type { MessagesTimelineRow } from "./MessagesTimeline.logic";
import {
  deriveTimelineMinimapItems,
  markdownPlainText,
  resolveTimelineMinimapPreview,
  type TimelineMinimapItem,
} from "./timelineMinimapItems";

type PromptMinimapItem = Extract<TimelineMinimapItem, { kind: "prompt" }>;

function previewPrompt(item: Omit<PromptMinimapItem, "kind">): PromptMinimapItem | null {
  const preview = resolveTimelineMinimapPreview({ kind: "prompt", ...item });
  return preview?.kind === "prompt" ? preview : null;
}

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
});

describe("resolveTimelineMinimapPreview", () => {
  it("previews a quote, a context chip and a file link in the user's message as their text", () => {
    const quote = serializeAssistantCitation({
      version: 1,
      environmentId: EnvironmentId.make("env-1"),
      threadId: ThreadId.make("thread-1"),
      messageId: MessageId.make("assistant-1"),
      text: "Array[int](0) misses on a cold start.",
      start: 0,
      end: 37,
      prefix: "",
      suffix: "",
      comment: "why *twice*?",
    });
    const file = formatComposerContextReference({
      kind: "file",
      contextId: toComposerContextId("init"),
      label: "__init__.py",
    });
    const preview = resolveTimelineMinimapPreview({
      kind: "prompt",
      id: "turn-1",
      rowIndex: 0,
      userText: `${quote}\nWhere do ${file} and [math.ts](src/math.ts) cover this **now**?`,
      assistantText: null,
    });
    expect(preview?.userText).toBe(
      "Array[int](0) misses on a cold start. Comment: why *twice*? Where do __init__.py and math.ts cover this now?",
    );
  });
  it("previews a known model mention as its slug only where the message shows a chip", () => {
    const file = formatComposerContextReference({
      kind: "file",
      contextId: toComposerContextId("notes"),
      label: "model:codex/notes.md",
    });
    const known = new Set(["codex/o1", "codex/o3", "codex/o4[1m]", "my_codex/gpt_5_4_mini"]);
    let catalogReads = 0;
    const catalog = () => {
      catalogReads += 1;
      return (instanceId: string, model: string) => known.has(`${instanceId}/${model}`);
    };
    const preview = resolveTimelineMinimapPreview(
      {
        id: "turn-1",
        rowIndex: 0,
        userText: `# Plan for model:codex/o1\n\nAsk model:my_codex/gpt_5_4_mini, not \`model:codex/o1\`, [model:codex/o1](https://example.org) or model:missing/custom, about ${file}\n\n- then **model:codex/o4[1m]**\n\n| Model |\n| --- |\n| model:codex/o3 |\n\n\`\`\`\nmodel:codex/o3\n\`\`\``,
        assistantText: "Ran “model:codex/o1” and model:codex/o1-extra.",
      },
      catalog,
    );
    expect(preview?.userText).toBe(
      "Plan for model:codex/o1 Ask gpt_5_4_mini, not model:codex/o1, model:codex/o1 or model:missing/custom, about model:codex/notes.md then o4[1m] Model o3 model:codex/o3",
    );
    expect(preview?.assistantText).toBe("Ran “o1” and model:codex/o1-extra.");
    expect(catalogReads).toBe(2);

    resolveTimelineMinimapPreview(
      { id: "turn-2", rowIndex: 1, userText: "# model:codex/o1", assistantText: "No mention." },
      catalog,
    );
    expect(catalogReads).toBe(2);
  });
  it("keeps mentions in the block a preview is cut in, where later text can change them", () => {
    const catalog = () => (instanceId: string, model: string) =>
      `${instanceId}/${model}` === "codex/o1";
    const cutAfterO1 = `${"Ask model:codex/o1 [Details](https://example.org/".padEnd(1_483, "a")}) model\\:codex/o1`;
    expect(cutAfterO1).toHaveLength(1_500);
    const preview = resolveTimelineMinimapPreview(
      {
        id: "turn-1",
        rowIndex: 0,
        // The cut leaves `model:codex/o1` of an unknown model, and of a heading's text.
        userText: `${cutAfterO1}-extra`,
        assistantText: `Ask model:codex/o1 first.\n\nThen model:codex/o1 ${"a".repeat(1_500)}\n===`,
      },
      catalog,
    );
    expect(preview?.userText).toBe("Ask model:codex/o1 Details model:codex/o1");
    expect(preview?.assistantText).toMatch(/^Ask o1 first\. Then model:codex\/o1 a+$/);

    // A definition past the cut makes the bracketed text a link's label, which the message leaves as written.
    const labelled = resolveTimelineMinimapPreview(
      {
        id: "turn-3",
        rowIndex: 2,
        userText: null,
        assistantText: `Use model:codex/o1. See [model:codex/o1][docs] and [the *new* model:codex/o1].\n\nThen model:codex/o1 again.\n\n${"a".repeat(1_550)}\n\n[docs]: https://example.org`,
      },
      catalog,
    );
    expect(labelled?.assistantText).toMatch(
      /^Use o1\. See \[model:codex\/o1\]\[docs\] and \[the new model:codex\/o1\]\. Then o1 again\. a+$/,
    );

    const whole = resolveTimelineMinimapPreview(
      { id: "turn-2", rowIndex: 1, userText: cutAfterO1, assistantText: null },
      catalog,
    );
    expect(whole?.userText).toBe("Ask o1 Details o1");
  });
  it("keeps single tildes as the user message bubble shows them", () => {
    const preview = resolveTimelineMinimapPreview({
      kind: "prompt",
      id: "turn-1",
      rowIndex: 0,
      userText: "Deploy takes 2~3 days, review 4~5 days",
      assistantText: null,
    });
    expect(preview?.userText).toBe("Deploy takes 2~3 days, review 4~5 days");
  });
  it("leaves out a GitHub alert marker the message shows as the callout's label", () => {
    const preview = previewPrompt({
      id: "turn-1",
      rowIndex: 0,
      userText: "> [!NOTE]  \n> Run the tests first.",
      assistantText: "Done.\n\n> [!warning]\n> The cache is cold.\n\n> [!TIP] Keep this.",
    });
    expect(preview?.userText).toBe("Run the tests first.");
    expect(preview?.assistantText).toBe("Done. The cache is cold. [!TIP] Keep this.");
    expect(markdownPlainText("> \\[!NOTE\\]\n> Literal.")).toBe("[!NOTE] Literal.");
  });
  it("runs the text inside inline HTML together, as the reply shows it", () => {
    const preview = previewPrompt({
      id: "turn-1",
      rowIndex: 0,
      userText: null,
      assistantText: "Press <kbd><kbd>Ctrl</kbd>+<kbd>C</kbd></kbd>, then <b>`vp test`.</b>",
    });
    expect(preview?.assistantText).toBe("Press Ctrl+C, then vp test.");
  });
  it("previews Codex citations, follow-ups and templates as the chip and label they show", () => {
    const preview = previewPrompt({
      id: "turn-1",
      rowIndex: 0,
      userText:
        'Is <div class="x"> in :codex-file-citation{path="/repo/src/app.ts" line_range_start="12"} or `:codex-file-citation{path="/a.ts"}`?',
      assistantText:
        'See :codex-file-citation{path="/repo/src/app.ts" line_range_start="12"} and :codex-followup[**run** `vp test`]{prompt="Run the tests"}.\n\n::artifact-template{skill_name="artifact-template-hello-world" skill_directory="/skills/hello" display_name="Hello World" artifact_kind="document"}',
    });
    expect(preview?.userText).toBe(
      'Is <div class="x"> in app.ts or :codex-file-citation{path="/a.ts"}?',
    );
    expect(preview?.assistantText).toBe(
      "See app.ts and run vp test. Hello World (Document template)",
    );
  });

  it("runs the text inside u, mark and small together, as the reply shows it", () => {
    const preview = previewPrompt({
      id: "turn-1",
      rowIndex: 0,
      userText: null,
      assistantText: "<mark>**Note**: run</mark> <u>`vp test`.</u> <small>See *docs*.</small>",
    });
    expect(preview?.assistantText).toBe("Note: run vp test. See docs.");
  });

  it("runs the text inside a details summary together, as the reply shows it", () => {
    const preview = previewPrompt({
      id: "turn-1",
      rowIndex: 0,
      userText: null,
      assistantText:
        "<details>\n<summary>Test output (<code>vp test</code>)</summary>\n\nAll 12 tests passed.\n\n</details>",
    });
    expect(preview?.assistantText).toBe("Test output (vp test) All 12 tests passed.");
  });

  it("runs the text inside a definition list's terms and details together", () => {
    const preview = previewPrompt({
      id: "turn-1",
      rowIndex: 0,
      userText: null,
      assistantText:
        "<dl>\n<dt><code>--force</code>:</dt>\n<dd>Skips the <b>check</b>.</dd>\n</dl>",
    });
    expect(preview?.assistantText).toBe("--force: Skips the check.");
  });

  it("keeps raised and lowered numbers apart from the digits before them", () => {
    const preview = previewPrompt({
      id: "turn-1",
      rowIndex: 0,
      userText: null,
      assistantText: "Capacity is 10<sup>6</sup> rows of H<sub>2</sub>O, decay 10<sup>-3</sup>",
    });
    expect(preview?.assistantText).toBe("Capacity is 10⁶ rows of H₂O, decay 10⁻³");
  });

  it("keeps paragraphs inside a definition's details apart", () => {
    const preview = previewPrompt({
      id: "turn-1",
      rowIndex: 0,
      userText: null,
      assistantText: "<dl><dt>Term</dt><dd><p>One.</p><p>Two.</p></dd></dl>",
    });
    expect(preview?.assistantText).toBe("Term One. Two.");
  });

  it("keeps task list markers, as copied text does", () => {
    const preview = previewPrompt({
      id: "turn-1",
      rowIndex: 0,
      userText: "- [x] Ship it\n- [ ] Tell people",
      assistantText: "- [x] Tests\n\n- [ ] Docs",
    });
    expect(preview?.userText).toBe("[x] Ship it [ ] Tell people");
    expect(preview?.assistantText).toBe("[x] Tests [ ] Docs");
  });

  it("keeps adjacent badge labels apart, linked or not", () => {
    const preview = previewPrompt({
      id: "turn-1",
      rowIndex: 0,
      userText: null,
      assistantText:
        "[![build](https://x/b.svg)](https://x/ci)[![coverage](https://x/c.svg)](https://x/cov)![](https://x/e.svg)![license](https://x/l.svg)",
    });
    expect(preview?.assistantText).toBe("build coverage license");
  });
});

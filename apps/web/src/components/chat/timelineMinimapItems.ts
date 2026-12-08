import type { AssistantThreadBookmark, MessageId } from "@t3tools/contracts";
import {
  assistantCitationsToPlainText,
  splitsSurrogatePair,
} from "@t3tools/shared/assistantCitations";
import { parseThreadLinkHref } from "@t3tools/shared/threadLinks";
import {
  isAttachmentOnlyBootstrapPrompt,
  replaceComposerContextReferences,
} from "@t3tools/shared/composerContextReferences";
import type { Nodes } from "hast";

import { markdownTree } from "~/markdown/wordsHast";

import type { MessagesTimelineRow } from "./MessagesTimeline.logic";

/**
 * One line on the rail. Prompts carry the turn structure; bookmarks sit between
 * the two prompts that bracket them, ordered by where they fall in the turn, so
 * a bookmark reads as its own stop rather than a dot interpolated onto a prompt.
 */
export type TimelineMinimapItem =
  | {
      readonly kind: "prompt";
      readonly id: string;
      readonly rowIndex: number;
      readonly userText: string | null;
      readonly assistantText: string | null;
    }
  | {
      readonly kind: "bookmark";
      readonly id: string;
      readonly rowIndex: number;
      readonly bookmark: AssistantThreadBookmark;
      /** The prompt this bookmark's turn belongs to, shown under the quote. */
      readonly userText: string | null;
    };

const NO_BOOKMARKS: ReadonlyMap<MessageId, ReadonlyArray<AssistantThreadBookmark>> = new Map();

export function deriveTimelineMinimapItems(
  rows: ReadonlyArray<MessagesTimelineRow>,
  bookmarksByMessageId: ReadonlyMap<
    MessageId,
    ReadonlyArray<AssistantThreadBookmark>
  > = NO_BOOKMARKS,
): TimelineMinimapItem[] {
  const items: TimelineMinimapItem[] = [];
  // Tracks the prompt whose turn we are inside, so a bookmark on an assistant
  // message can name the prompt that produced it.
  let currentUserText: string | null = null;
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    if (row?.kind !== "message") {
      continue;
    }

    if (row.message.role === "user") {
      currentUserText = isAttachmentOnlyBootstrapPrompt(row.message.text) ? "" : row.message.text;
      items.push({
        kind: "prompt",
        id: row.id,
        rowIndex: index,
        userText: currentUserText,
        assistantText: resolveFinalAssistantTextForTurn(rows, index),
      });
      continue;
    }

    if (row.message.role !== "assistant" || bookmarksByMessageId.size === 0) {
      continue;
    }
    const messageBookmarks = bookmarksByMessageId.get(row.message.id);
    if (!messageBookmarks || messageBookmarks.length === 0) {
      continue;
    }
    // Row order already sequences messages within the turn; sorting by anchor
    // offset sequences several bookmarks inside one message.
    const ordered = [...messageBookmarks].sort((a, b) => a.citation.start - b.citation.start);
    for (const bookmark of ordered) {
      items.push({
        kind: "bookmark",
        id: `bookmark:${bookmark.id}`,
        rowIndex: index,
        bookmark,
        userText: currentUserText,
      });
    }
  }
  return items;
}

function resolveFinalAssistantTextForTurn(
  rows: ReadonlyArray<MessagesTimelineRow>,
  userRowIndex: number,
) {
  let finalAssistantText: string | null = null;
  for (let index = userRowIndex + 1; index < rows.length; index += 1) {
    const row = rows[index];
    if (row?.kind !== "message") {
      continue;
    }
    if (row.message.role === "user") {
      break;
    }
    if (row.message.role === "assistant") {
      finalAssistantText = row.message.text ?? null;
    }
  }
  return finalAssistantText;
}

// Elements whose children run together; every other element is separated by a space.
// A tight list item holds its text bare, without the paragraph a loose one wraps it in.
const INLINE_PARENTS = new Set([
  "p",
  "li",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "td",
  "th",
  "em",
  "strong",
  "del",
  "a",
  "code",
  "span",
  "sup",
  "sub",
]);

function markdownNodeText(node: Nodes): string {
  if (node.type === "text") return node.value;
  if (node.type === "element" && node.tagName === "br") return " ";
  if (node.type === "element" && node.tagName === "img") return String(node.properties.alt ?? "");
  if (node.type !== "element" && node.type !== "root") return "";
  // Footnote markers and the footnote list are not part of the message's prose.
  if (
    node.type === "element" &&
    (node.properties.dataFootnotes !== undefined || node.properties.dataFootnoteRef !== undefined)
  )
    return "";
  const separator = node.type === "element" && INLINE_PARENTS.has(node.tagName) ? "" : " ";
  const text = node.children.map(markdownNodeText).join(separator);
  // A thread autolink's only text is its URL.
  return node.type === "element" && node.tagName === "a" && parseThreadLinkHref(text) !== null
    ? "a thread"
    : text;
}

/** Markdown as one line of the text it renders, without markup or link targets. */
export function markdownPlainText(
  markdown: string,
  options?: { escapeHtml?: boolean; singleTilde?: boolean },
): string {
  return markdownNodeText(markdownTree(markdown, options)).replace(/\s+/g, " ").trim();
}

// The tooltip shows a few lines; bound parsing work for long messages and streaming responses.
function markdownMinimapPreview(
  markdown: string | null,
  options?: { escapeHtml?: boolean; singleTilde?: boolean },
) {
  if (markdown === null) return null;
  const compact = markdownPlainText(
    markdown.slice(0, splitsSurrogatePair(markdown, 1_500) ? 1_499 : 1_500),
    options,
  );
  return compact.length > 0 ? compact : null;
}

function compactMinimapPreview(text: string | null | undefined) {
  const compact = text?.replace(/\s+/g, " ").trim() ?? "";
  return compact.length > 0 ? compact : null;
}

export function resolveTimelineMinimapPreview(
  item: TimelineMinimapItem | null,
): TimelineMinimapItem | null {
  if (item === null) {
    return null;
  }
  return item.kind === "bookmark"
    ? { ...item, userText: compactMinimapPreview(item.userText) }
    : {
        ...item,
        // Before markdown parsing, which would reduce a citation link to "Assistant quote".
        userText: markdownMinimapPreview(
          item.userText === null
            ? null
            : assistantCitationsToPlainText(
                replaceComposerContextReferences(item.userText, (reference) => reference.label),
              ),
          // As the bubble reads it: a single `~` stays text.
          { escapeHtml: true, singleTilde: false },
        ),
        assistantText: markdownMinimapPreview(item.assistantText),
      };
}

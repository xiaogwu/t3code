import type { AssistantThreadBookmark } from "@t3tools/contracts";

/**
 * Finds the bookmark whose anchor overlaps the given selection, so the
 * selection popup can render the bookmark toggle as active/filled and
 * remove the right bookmark on click. Overlap, not exact range equality:
 * a slightly different re-selection (drag start/end a character off) must
 * still resolve to the same bookmark.
 */
export function findOverlappingBookmark(
  bookmarks: ReadonlyArray<AssistantThreadBookmark>,
  selection: { readonly messageId: string; readonly start: number; readonly end: number },
): AssistantThreadBookmark | null {
  for (const bookmark of bookmarks) {
    const citation = bookmark.citation;
    if (citation.messageId !== selection.messageId) continue;
    if (citation.start < selection.end && selection.start < citation.end) {
      return bookmark;
    }
  }
  return null;
}

export interface ThreadMarkMessage {
  readonly id: string;
  readonly role: string;
  readonly text: string;
}

export interface ThreadMark {
  readonly bookmark: AssistantThreadBookmark;
  readonly prompt: string | null;
}

/**
 * Bookmarks in timeline order, each with the user prompt that led to it. Bookmarks on messages
 * that are not loaded (earlier history) come first, oldest first, with no prompt.
 */
export function orderThreadMarks(
  bookmarks: ReadonlyArray<AssistantThreadBookmark>,
  messages: ReadonlyArray<ThreadMarkMessage>,
): ReadonlyArray<ThreadMark> {
  const indexById = new Map(messages.map((message, index) => [message.id, index]));
  const loaded: Array<{ bookmark: AssistantThreadBookmark; index: number }> = [];
  const unloaded: AssistantThreadBookmark[] = [];
  for (const bookmark of bookmarks) {
    const index = indexById.get(bookmark.citation.messageId);
    if (index === undefined) unloaded.push(bookmark);
    else loaded.push({ bookmark, index });
  }
  unloaded.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  loaded.sort((a, b) => a.index - b.index || a.bookmark.citation.start - b.bookmark.citation.start);

  const promptBefore = (index: number) => {
    for (let i = index - 1; i >= 0; i -= 1) {
      const message = messages[i];
      if (message?.role === "user") return message.text;
    }
    return null;
  };
  return [
    ...unloaded.map((bookmark) => ({ bookmark, prompt: null })),
    ...loaded.map(({ bookmark, index }) => ({ bookmark, prompt: promptBefore(index) })),
  ];
}

import type { AssistantThreadBookmark } from "@t3tools/contracts/assistantCitations";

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

const EMPTY_THREAD_MARKS: ReadonlyArray<ThreadMark> = [];

/**
 * Bookmarks in timeline order, each with the user prompt that led to it. Bookmarks on messages
 * that are not loaded (earlier history) come first, oldest first, with no prompt.
 */
export function orderThreadMarks(
  bookmarks: ReadonlyArray<AssistantThreadBookmark>,
  messages: ReadonlyArray<ThreadMarkMessage>,
): ReadonlyArray<ThreadMark> {
  if (bookmarks.length === 0) return EMPTY_THREAD_MARKS;
  const indexById = new Map<string, number>();
  const promptBeforeByIndex: Array<string | null> = new Array(messages.length);
  let lastUserPrompt: string | null = null;
  for (let i = 0; i < messages.length; i += 1) {
    const message = messages[i]!;
    indexById.set(message.id, i);
    promptBeforeByIndex[i] = lastUserPrompt;
    if (message.role === "user") lastUserPrompt = message.text;
  }
  const loaded: Array<{ bookmark: AssistantThreadBookmark; index: number }> = [];
  const unloaded: AssistantThreadBookmark[] = [];
  for (const bookmark of bookmarks) {
    const index = indexById.get(bookmark.citation.messageId);
    if (index === undefined) unloaded.push(bookmark);
    else loaded.push({ bookmark, index });
  }
  unloaded.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  loaded.sort((a, b) => a.index - b.index || a.bookmark.citation.start - b.bookmark.citation.start);

  return [
    ...unloaded.map((bookmark) => ({ bookmark, prompt: null })),
    ...loaded.map(({ bookmark, index }) => ({
      bookmark,
      prompt: promptBeforeByIndex[index] ?? null,
    })),
  ];
}
